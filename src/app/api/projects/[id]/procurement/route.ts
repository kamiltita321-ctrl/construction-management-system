import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess, requireProjectAccess } from "@/lib/auth-server";
import { Role } from "@prisma/client";

// GET /api/projects/[id]/procurement - List small-item procurement requests
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { role, userId } = auth.session;

    const project = await prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        managerId: true,
        engineers: { select: { id: true } },
      },
    });
    if (!project) {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }

    const canView =
      hasGlobalProjectAccess(role) ||
      (role === Role.PROJECT_MANAGER && project.managerId === userId) ||
      project.engineers.some((e) => e.id === userId);

    if (!canView) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const requests = await prisma.procurementRequest.findMany({
      where: { projectId: id },
      include: {
        requestedBy: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ requests });
  } catch (error: any) {
    console.error("GET /api/projects/[id]/procurement error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/projects/[id]/procurement - Site Engineer initiates small-item request
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { userId, role, firstName, lastName } = auth.session;

    if (role !== Role.SITE_ENGINEER) {
      return NextResponse.json(
        { error: "Only Site Engineers can initiate small-item procurement requests." },
        { status: 403 }
      );
    }

    const access = await requireProjectAccess(userId, role, id);
    if (!access.allowed) return access.response;

    const body = await req.json();
    const { itemName, quantity, unit, estimatedCost, justification } = body;

    if (!itemName || !String(itemName).trim() || !unit || !String(unit).trim() || quantity === undefined) {
      return NextResponse.json(
        { error: "Missing required fields: itemName, quantity, unit" },
        { status: 400 }
      );
    }

    const parsedQty = Number(quantity);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      return NextResponse.json({ error: "Quantity must be greater than 0." }, { status: 400 });
    }

    const parsedCost =
      estimatedCost !== undefined && estimatedCost !== null && estimatedCost !== ""
        ? Number(estimatedCost)
        : null;
    if (parsedCost !== null && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
      return NextResponse.json({ error: "Estimated cost must be 0 or greater." }, { status: 400 });
    }

    const project = await prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        engineers: { select: { id: true, role: true } },
      },
    });
    if (!project) {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }

    let ceIds = project.engineers
      .filter((e) => e.role === Role.CONSTRUCTION_ENGINEER)
      .map((e) => e.id);
    if (ceIds.length === 0) {
      const fallbackCEs = await prisma.user.findMany({
        where: { role: Role.CONSTRUCTION_ENGINEER, isActive: true },
        select: { id: true },
      });
      ceIds = fallbackCEs.map((c) => c.id);
    }

    const createdId = await prisma.$transaction(async (tx) => {
      const created = await tx.procurementRequest.create({
        data: {
          projectId: id,
          itemName: String(itemName).trim(),
          quantity: parsedQty,
          unit: String(unit).trim(),
          estimatedCost: parsedCost,
          justification: justification ? String(justification).trim() : null,
          status: "PENDING_CE",
          requestedById: userId,
        },
        select: { id: true },
      });

      if (ceIds.length > 0) {
        await tx.notification.createMany({
          data: ceIds.map((ceId) => ({
            userId: ceId,
            title: `Procurement Request: ${String(itemName).trim()}`,
            message: `Site Engineer ${firstName} ${lastName} requested ${parsedQty} ${String(unit).trim()}. Awaiting CE vetting.`,
            link: `/dashboard/projects/${id}`,
          })),
        });
      }

      return created.id;
    });

    const request = await prisma.procurementRequest.findUnique({
      where: { id: createdId },
      include: {
        requestedBy: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
      },
    });

    return NextResponse.json({ request }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/projects/[id]/procurement error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PATCH /api/projects/[id]/procurement - Sequential pipeline:
// PENDING_CE (CE vet/reject) -> PENDING_PM (PM approve/reject) -> APPROVED (Exec order) -> ORDERED (Exec delivered)
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { userId, role, firstName, lastName } = auth.session;
    const access = await requireProjectAccess(userId, role, id);
    if (!access.allowed) return access.response;

    const body = await req.json();
    const { requestId, action, notes, orderRef } = body;

    if (!requestId || !action) {
      return NextResponse.json({ error: "Missing requestId or action" }, { status: 400 });
    }

    const pr = await prisma.procurementRequest.findUnique({
      where: { id: requestId },
      include: {
        project: { select: { id: true, managerId: true } },
      },
    });

    if (!pr || pr.projectId !== id) {
      return NextResponse.json({ error: "Procurement request not found." }, { status: 404 });
    }

    const currentStatus = pr.status;
    if (currentStatus === "DELIVERED" || currentStatus === "REJECTED") {
      return NextResponse.json(
        { error: `This procurement request is already ${currentStatus.toLowerCase()} and locked.` },
        { status: 400 }
      );
    }

    const isCE = role === Role.CONSTRUCTION_ENGINEER;
    const isPM = role === Role.PROJECT_MANAGER;
    const isExec = hasGlobalProjectAccess(role);
    const actorName = `${firstName} ${lastName}`;
    const trimmedNotes = notes ? String(notes).trim() : null;
    const pageLink = `/dashboard/projects/${id}`;
    const notifTitle = `Procurement: ${pr.itemName}`;

    let updateData: Record<string, unknown> = {};
    const notificationsToCreate: Array<{ userId: string; title: string; message: string; link: string }> = [];

    if (action === "CE_VET") {
      if (!isCE) {
        return NextResponse.json({ error: "Only the Construction Engineer can vet procurement requests." }, { status: 403 });
      }
      if (currentStatus !== "PENDING_CE") {
        return NextResponse.json({ error: `Cannot vet request at status "${currentStatus}".` }, { status: 400 });
      }
      updateData = { status: "PENDING_PM", ceNotes: trimmedNotes };
      notificationsToCreate.push({
        userId: pr.project.managerId,
        title: notifTitle,
        message: `Vetted by Construction Engineer ${actorName} (${pr.quantity} ${pr.unit}). Awaiting PM approval.`,
        link: pageLink,
      });
    } else if (action === "CE_REJECT") {
      if (!isCE) {
        return NextResponse.json({ error: "Only the Construction Engineer can reject at vetting stage." }, { status: 403 });
      }
      if (currentStatus !== "PENDING_CE") {
        return NextResponse.json({ error: `Cannot reject request at status "${currentStatus}".` }, { status: 400 });
      }
      if (!trimmedNotes) {
        return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
      }
      updateData = { status: "REJECTED", ceNotes: trimmedNotes };
      notificationsToCreate.push({
        userId: pr.requestedById,
        title: notifTitle,
        message: `Rejected by Construction Engineer ${actorName}: "${trimmedNotes.substring(0, 120)}"`,
        link: pageLink,
      });
    } else if (action === "PM_APPROVE") {
      if (!isPM) {
        return NextResponse.json({ error: "Only the Project Manager can approve procurement requests." }, { status: 403 });
      }
      if (pr.project.managerId !== userId) {
        return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
      }
      if (currentStatus !== "PENDING_PM") {
        return NextResponse.json({ error: `Cannot approve request at status "${currentStatus}". CE vetting is required first.` }, { status: 400 });
      }
      updateData = { status: "APPROVED", pmNotes: trimmedNotes, approverId: userId };

      const execUsers = await prisma.user.findMany({
        where: {
          role: { in: [Role.SYSTEM_ADMIN, Role.GENERAL_MANAGER, Role.DEPUTY_GENERAL_MANAGER, Role.VP_OF_CONSTRUCTION] },
          isActive: true,
        },
        select: { id: true },
      });
      for (const ex of execUsers) {
        notificationsToCreate.push({
          userId: ex.id,
          title: notifTitle,
          message: `Approved by PM ${actorName} (${pr.quantity} ${pr.unit}). Alert Supply & Logistics / Purchaser to procure.`,
          link: pageLink,
        });
      }
    } else if (action === "PM_REJECT") {
      if (!isPM) {
        return NextResponse.json({ error: "Only the Project Manager can reject procurement requests." }, { status: 403 });
      }
      if (pr.project.managerId !== userId) {
        return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
      }
      if (currentStatus !== "PENDING_PM") {
        return NextResponse.json({ error: `Cannot reject request at status "${currentStatus}".` }, { status: 400 });
      }
      if (!trimmedNotes) {
        return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
      }
      updateData = { status: "REJECTED", pmNotes: trimmedNotes, approverId: userId };
      notificationsToCreate.push({
        userId: pr.requestedById,
        title: notifTitle,
        message: `Rejected by Project Manager ${actorName}: "${trimmedNotes.substring(0, 120)}"`,
        link: pageLink,
      });
    } else if (action === "MARK_ORDERED") {
      if (!isExec) {
        return NextResponse.json({ error: "Only Head Office / Supply & Logistics can mark items ordered." }, { status: 403 });
      }
      if (currentStatus !== "APPROVED") {
        return NextResponse.json({ error: "Only PM-approved requests can be marked ordered." }, { status: 400 });
      }
      updateData = { status: "ORDERED", orderRef: orderRef ? String(orderRef).trim() : null };
      notificationsToCreate.push({
        userId: pr.requestedById,
        title: notifTitle,
        message: `Purchase order placed by ${actorName}${orderRef ? ` (Ref: ${String(orderRef).trim()})` : ""}.`,
        link: pageLink,
      });
    } else if (action === "MARK_DELIVERED") {
      if (!isExec) {
        return NextResponse.json({ error: "Only Head Office / Supply & Logistics can confirm delivery." }, { status: 403 });
      }
      if (currentStatus !== "ORDERED") {
        return NextResponse.json({ error: "Only ordered requests can be marked delivered." }, { status: 400 });
      }
      updateData = { status: "DELIVERED" };
      notificationsToCreate.push({
        userId: pr.requestedById,
        title: notifTitle,
        message: `Delivered to storekeeper (${pr.quantity} ${pr.unit}). Confirmed by ${actorName}.`,
        link: pageLink,
      });
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }

    const updatedCount = await prisma.$transaction(async (tx) => {
      const result = await tx.procurementRequest.updateMany({
        where: { id: requestId, projectId: id, status: currentStatus },
        data: updateData,
      });
      if (result.count === 0) return 0;
      if (notificationsToCreate.length > 0) {
        await tx.notification.createMany({ data: notificationsToCreate });
      }
      return result.count;
    });

    if (updatedCount === 0) {
      return NextResponse.json(
        { error: "This procurement request was modified by another user. Please refresh." },
        { status: 409 }
      );
    }

    const updated = await prisma.procurementRequest.findUnique({
      where: { id: requestId },
      include: {
        requestedBy: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
      },
    });

    return NextResponse.json({ request: updated });
  } catch (error: any) {
    console.error("PATCH /api/projects/[id]/procurement error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
