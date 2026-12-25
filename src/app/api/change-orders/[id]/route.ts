import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess, requireProjectAccess } from "@/lib/auth-server";
import { Role, OrderStatus } from "@prisma/client";
import { activateProjectIfPlanning, checkAndCompleteProject } from "@/lib/project-status";

// Clean one-way Change Order pipeline:
// INITIATED (Draft PM) → CE_REVIEW (Sent to CE) → SE_EXECUTION (Sent to SE) → COMPLETED
const STAGE_LABELS: Record<string, string> = {
  INITIATED: "Draft (PM)",
  CE_REVIEW: "Sent to CE",
  SE_EXECUTION: "Sent to SE",
  COMPLETED: "Completed",
};

function canAccessChangeOrder(
  role: Role,
  userId: string,
  co: { project: { managerId: string; engineers: Array<{ id: string }> } }
) {
  if (hasGlobalProjectAccess(role)) return true;
  if (role === Role.PROJECT_MANAGER) return co.project.managerId === userId;
  return co.project.engineers.some((e) => e.id === userId);
}

// GET /api/change-orders/[id]
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;

    const changeOrder = await prisma.changeOrder.findUnique({
      where: { id },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            code: true,
            budget: true,
            managerId: true,
            engineers: { select: { id: true } },
          },
        },
        requester: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true, role: true } },
        history: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!changeOrder) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }

    if (!canAccessChangeOrder(role as Role, userId, changeOrder)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    return NextResponse.json({ changeOrder });
  } catch (error: any) {
    console.error("GET /api/change-orders/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PUT /api/change-orders/[id] - Advance Change Order through PM → CE → SE → Completed
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId, firstName, lastName } = auth.session;
    const body = await req.json();
    const { action } = body;

    if (body.workflowStage !== undefined || body.status !== undefined) {
      return NextResponse.json(
        { error: "Direct status or workflowStage modification is forbidden. Use workflow actions." },
        { status: 400 }
      );
    }

    if (!action) {
      return NextResponse.json({ error: "Action is required." }, { status: 400 });
    }

    const isPM = role === Role.PROJECT_MANAGER;
    const isCE = role === Role.CONSTRUCTION_ENGINEER;
    const isSE = role === Role.SITE_ENGINEER;

    const co = await prisma.changeOrder.findUnique({
      where: { id },
      include: {
        project: {
          include: { engineers: { select: { id: true, role: true } } },
        },
      },
    });

    if (!co) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }

    const access = await requireProjectAccess(userId, role, co.projectId);
    if (!access.allowed) return access.response;

    const stage = co.workflowStage;

    if (stage === "COMPLETED" || co.status === OrderStatus.COMPLETED) {
      return NextResponse.json(
        { error: "This Change Order is already completed and locked." },
        { status: 400 }
      );
    }

    // ── Edit draft Change Order metadata (PM only, before sending to CE) ──
    if (action === "edit") {
      if (!isPM || co.requesterId !== userId || stage !== "INITIATED" || co.status !== OrderStatus.DRAFT) {
        return NextResponse.json(
          { error: "Only the initiating Project Manager can edit a Change Order while it is in Draft (PM) stage." },
          { status: 403 }
        );
      }

      const updateData: { title?: string; description?: string; estimatedCost?: number } = {};
      if (body.title !== undefined) {
        const trimmedTitle = String(body.title).trim();
        if (!trimmedTitle) {
          return NextResponse.json({ error: "Title cannot be empty." }, { status: 400 });
        }
        updateData.title = trimmedTitle;
      }
      if (body.description !== undefined) {
        const trimmedDesc = String(body.description).trim();
        if (!trimmedDesc) {
          return NextResponse.json({ error: "Description cannot be empty." }, { status: 400 });
        }
        updateData.description = trimmedDesc;
      }
      if (body.estimatedCost !== undefined) {
        const parsedCost = Number(body.estimatedCost);
        if (!Number.isFinite(parsedCost) || parsedCost <= 0) {
          return NextResponse.json({ error: "Estimated cost must be a positive number." }, { status: 400 });
        }
        updateData.estimatedCost = parsedCost;
      }

      await prisma.changeOrder.update({
        where: { id },
        data: updateData,
        select: { id: true },
      });

      const updatedCO = await prisma.changeOrder.findUnique({
        where: { id },
        include: {
          project: { select: { name: true, code: true, budget: true } },
          requester: { select: { firstName: true, lastName: true, role: true } },
          approver: { select: { firstName: true, lastName: true } },
          history: { orderBy: { createdAt: "desc" } },
          comments: { orderBy: { createdAt: "asc" } },
        },
      });

      return NextResponse.json({ changeOrder: updatedCO });
    }

    const actorName = `${firstName} ${lastName}`;
    const note = String(body.note || body.comment || "").trim();
    const notifTitle = `Change Order: ${co.title}`;
    const pageLink = `/dashboard/projects/${co.projectId}`;

    let nextStage: string = stage;
    let nextStatus: OrderStatus = co.status;
    const notificationsToCreate: Array<{ userId: string; title: string; message: string; link: string }> = [];

    switch (action) {
      // Step 1: PM explicitly sends draft Change Order to Construction Engineer
      case "pm_send_to_ce": {
        if (!isPM) {
          return NextResponse.json(
            { error: "Only the Project Manager can send a Change Order to the Construction Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "INITIATED") {
          return NextResponse.json(
            { error: `Cannot send: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }

        const projectCEs = co.project.engineers.filter((e) => e.role === Role.CONSTRUCTION_ENGINEER);
        if (projectCEs.length === 0) {
          return NextResponse.json(
            { error: "No Construction Engineer is assigned to this project. Please assign one first." },
            { status: 400 }
          );
        }

        nextStage = "CE_REVIEW";
        nextStatus = OrderStatus.IN_PROGRESS;

        for (const ce of projectCEs) {
          notificationsToCreate.push({
            userId: ce.id,
            title: notifTitle,
            message: `Change Order sent by Project Manager (${actorName}). Ready to forward to Site Engineer.`,
            link: pageLink,
          });
        }
        break;
      }

      // Step 2: CE forwards Change Order to Site Engineer
      case "ce_send_to_se": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can send a Change Order to the Site Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "CE_REVIEW") {
          return NextResponse.json(
            { error: `Cannot send: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }

        const projectSEs = co.project.engineers.filter((e) => e.role === Role.SITE_ENGINEER);
        if (projectSEs.length === 0) {
          return NextResponse.json(
            { error: "No Site Engineer is assigned to this project. Please assign one first." },
            { status: 400 }
          );
        }

        nextStage = "SE_EXECUTION";
        nextStatus = OrderStatus.IN_PROGRESS;

        for (const se of projectSEs) {
          notificationsToCreate.push({
            userId: se.id,
            title: notifTitle,
            message: `Change Order dispatched by Construction Engineer (${actorName}). Ready for execution.`,
            link: pageLink,
          });
        }
        break;
      }

      // Step 3: SE marks Change Order completed (result saved for reporting)
      case "se_complete": {
        if (!isSE) {
          return NextResponse.json(
            { error: "Only the Site Engineer can mark a Change Order as completed." },
            { status: 403 }
          );
        }
        if (stage !== "SE_EXECUTION") {
          return NextResponse.json(
            { error: `Cannot complete: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }

        nextStage = "COMPLETED";
        nextStatus = OrderStatus.COMPLETED;

        notificationsToCreate.push({
          userId: co.requesterId,
          title: notifTitle,
          message: `Change Order marked completed by Site Engineer (${actorName}). Result saved for reporting.`,
          link: pageLink,
        });
        break;
      }

      default:
        return NextResponse.json(
          { error: "Invalid action. Change Orders follow the PM → CE → SE → Completed workflow." },
          { status: 400 }
        );
    }

    const txResult = await prisma.$transaction(async (tx) => {
      const updated = await tx.changeOrder.updateMany({
        where: { id, workflowStage: stage, status: co.status },
        data: {
          workflowStage: nextStage,
          status: nextStatus,
          rejectionReason: null,
          lastReturnReason: null,
        },
      });

      if (updated.count === 0) {
        return { conflict: true as const };
      }

      await tx.changeOrderHistory.create({
        data: {
          changeOrderId: id,
          fromStage: stage,
          toStage: nextStage,
          action,
          actorId: userId,
          actorName,
          actorRole: role,
          note: note || null,
        },
      });

      if (notificationsToCreate.length > 0) {
        await tx.notification.createMany({ data: notificationsToCreate });
      }

      return { conflict: false as const };
    });

    if (txResult.conflict) {
      return NextResponse.json(
        { error: "This Change Order was modified by another user. Please refresh and try again." },
        { status: 409 }
      );
    }

    if (action === "pm_send_to_ce" || action === "ce_send_to_se") {
      await activateProjectIfPlanning(co.projectId, `Change Order "${co.title}" dispatched`);
    } else if (action === "se_complete") {
      await checkAndCompleteProject(co.projectId);
    }

    const freshChangeOrder = await prisma.changeOrder.findUnique({
      where: { id },
      include: {
        project: { select: { name: true, code: true, budget: true } },
        requester: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
        history: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ changeOrder: freshChangeOrder });
  } catch (error: any) {
    console.error("PUT /api/change-orders/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/change-orders/[id] - Delete unsubmitted DRAFT Change Order (PM only)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;

    const co = await prisma.changeOrder.findUnique({
      where: { id },
      select: { id: true, projectId: true, requesterId: true, workflowStage: true, status: true },
    });

    if (!co) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }

    const access = await requireProjectAccess(userId, role, co.projectId);
    if (!access.allowed) return access.response;

    if (role !== Role.PROJECT_MANAGER || co.requesterId !== userId) {
      return NextResponse.json(
        { error: "Only the initiating Project Manager can delete a draft Change Order." },
        { status: 403 }
      );
    }

    if (co.workflowStage !== "INITIATED" || co.status !== OrderStatus.DRAFT) {
      return NextResponse.json(
        { error: "Only unsubmitted draft Change Orders can be deleted." },
        { status: 400 }
      );
    }

    await prisma.changeOrder.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/change-orders/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
