import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth } from "@/lib/auth-server";
import { Role, OrderStatus } from "@prisma/client";
import { evaluateBudgetGate, isValidInternalUploadUrl } from "@/lib/change-order-utils";

// GET /api/change-orders - List change orders (role-scoped) with pending stage counters
export async function GET() {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;
    const isFieldEngineer =
      role === Role.CONSTRUCTION_ENGINEER ||
      role === Role.OFFICE_ENGINEER ||
      role === Role.SITE_ENGINEER;

    let whereClause: Record<string, unknown> = {};
    if (isFieldEngineer) {
      whereClause = {
        OR: [
          { project: { engineers: { some: { id: userId } } } },
          { requesterId: userId },
        ],
      };
    } else if (role === Role.PROJECT_MANAGER) {
      whereClause = {
        OR: [{ requesterId: userId }, { project: { managerId: userId } }],
      };
    }

    const changeOrders = await prisma.changeOrder.findMany({
      where: whereClause,
      include: {
        project: { select: { name: true, code: true, budget: true } },
        requester: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
        history: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    });

    const pendingCounts: Record<string, number> = {
      INITIATED: 0,
      SE_EXECUTION: 0,
      CE_QC: 0,
      PM_APPROVAL: 0,
      CONSULTANT_REVIEW: 0,
      COMPLETED: 0,
      REJECTED: 0,
    };

    for (const co of changeOrders) {
      if (co.status === OrderStatus.REJECTED) {
        pendingCounts.REJECTED += 1;
      } else if (pendingCounts[co.workflowStage] !== undefined) {
        pendingCounts[co.workflowStage] += 1;
      }
    }

    return NextResponse.json({ changeOrders, pendingCounts });
  } catch (error: any) {
    console.error("GET /api/change-orders error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/change-orders - Create Change Order (Construction Engineer ONLY per workflow spec)
export async function POST(req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId, firstName, lastName } = auth.session;

    // Strict spec enforcement: ONLY the Construction Engineer can initiate Change Orders
    if (role !== Role.CONSTRUCTION_ENGINEER) {
      return NextResponse.json(
        { error: "Only the Construction Engineer can initiate Change Orders." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { title, description, estimatedCost, projectId, requestLetterUrl } = body;

    if (
      !title ||
      !String(title).trim() ||
      !description ||
      !String(description).trim() ||
      estimatedCost === undefined ||
      estimatedCost === null ||
      estimatedCost === "" ||
      !projectId
    ) {
      return NextResponse.json(
        { error: "Missing required fields: title, description, estimatedCost, projectId" },
        { status: 400 }
      );
    }

    const cost = Number(estimatedCost);
    if (!Number.isFinite(cost) || cost <= 0) {
      return NextResponse.json(
        { error: "Estimated cost must be a positive number greater than 0." },
        { status: 400 }
      );
    }

    if (requestLetterUrl && !isValidInternalUploadUrl(String(requestLetterUrl))) {
      return NextResponse.json(
        { error: "Invalid consultant request letter path. Please upload a file using the uploader." },
        { status: 400 }
      );
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, budget: true },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const actorName = `${firstName} ${lastName}`;

    // Atomic 25% budget gate check + creation + audit log entry (no `include` inside TiDB tx)
    const result = await prisma.$transaction(async (tx) => {
      const existingCOs = await tx.changeOrder.aggregate({
        where: {
          projectId,
          status: { in: [OrderStatus.DRAFT, OrderStatus.PENDING_APPROVAL, OrderStatus.APPROVED, OrderStatus.IN_PROGRESS, OrderStatus.COMPLETED] },
        },
        _sum: { estimatedCost: true },
      });

      const gate = evaluateBudgetGate(
        project.budget,
        existingCOs._sum.estimatedCost || 0,
        cost
      );

      if (!gate.allowed) {
        return { denied: true as const, gate };
      }

      const created = await tx.changeOrder.create({
        data: {
          title: String(title).trim(),
          description: String(description).trim(),
          estimatedCost: cost,
          status: OrderStatus.DRAFT,
          workflowStage: "INITIATED",
          projectId,
          requesterId: userId,
          requestLetterUrl: requestLetterUrl ? String(requestLetterUrl) : null,
        },
        select: { id: true },
      });

      await tx.changeOrderHistory.create({
        data: {
          changeOrderId: created.id,
          fromStage: "INITIATED",
          toStage: "INITIATED",
          action: "CREATE",
          actorId: userId,
          actorName,
          actorRole: role,
          note: `Change Order created ($${cost.toLocaleString()} — ${gate.requestedPct}% of budget; cumulative ${gate.projectedPct}% / 25% max).`,
        },
      });

      return { denied: false as const, id: created.id };
    });

    if (result.denied) {
      return NextResponse.json(
        {
          error: result.gate.error,
          code: "BUDGET_GATE_EXCEEDED",
          threshold: result.gate.threshold,
          existing: result.gate.existingTotal,
          requested: result.gate.requestedAmount,
          total: result.gate.projectedTotal,
          requestedPct: result.gate.requestedPct,
          projectedPct: result.gate.projectedPct,
        },
        { status: 422 }
      );
    }

    const changeOrder = await prisma.changeOrder.findUnique({
      where: { id: result.id },
      include: {
        project: { select: { name: true, code: true, budget: true } },
        requester: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
        history: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ changeOrder }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/change-orders error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
