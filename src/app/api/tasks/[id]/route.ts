import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess, requireProjectAccess } from "@/lib/auth-server";
import { Role, OrderStatus } from "@prisma/client";
import { activateProjectIfPlanning, checkAndCompleteProject } from "@/lib/project-status";

// Clean 2-step one-way Work Order pipeline:
// INITIATED (Draft CE) → SE_EXECUTION (Sent to SE) → COMPLETED
const STAGE_LABELS: Record<string, string> = {
  INITIATED: "Draft (CE)",
  SE_EXECUTION: "Sent to SE",
  COMPLETED: "Completed",
};

// PUT /api/tasks/[id] - Update or advance Work Order through CE → SE → Completed
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId, firstName, lastName } = auth.session;

    const task = await prisma.task.findUnique({
      where: { id },
      include: {
        project: {
          include: { engineers: { select: { id: true, role: true } } },
        },
      },
    });

    if (!task) {
      return NextResponse.json({ error: "Work order not found." }, { status: 404 });
    }

    const access = await requireProjectAccess(userId, role, task.projectId);
    if (!access.allowed) return access.response;

    const body = await req.json();
    const { action, progress, title, description, dueDate, assigneeId, comment } = body;

    const isCE = role === Role.CONSTRUCTION_ENGINEER;
    const isSE = role === Role.SITE_ENGINEER;
    const isPM = role === Role.PROJECT_MANAGER;

    // Prevent arbitrary status or workflowStage tampering
    if (body.workflowStage !== undefined || body.status !== undefined) {
      return NextResponse.json(
        { error: "Direct status or workflowStage modification is forbidden. Use workflow actions." },
        { status: 400 }
      );
    }

    // Completed Work Orders are immutable
    if (task.workflowStage === "COMPLETED" || task.status === OrderStatus.COMPLETED) {
      return NextResponse.json(
        { error: "This Work Order is already completed and locked." },
        { status: 400 }
      );
    }

    // ── Progress or draft metadata update ──
    if (action === "update_progress" || action === "edit" || (!action && progress !== undefined)) {
      const canUpdateProgress = isCE || isSE || isPM || role === Role.OFFICE_ENGINEER;
      if (!canUpdateProgress) {
        return NextResponse.json({ error: "Access denied." }, { status: 403 });
      }
      if (isPM && task.project.managerId !== userId) {
        return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
      }

      const updateData: Record<string, unknown> = {};
      if (progress !== undefined) {
        const parsed = parseInt(progress);
        if (isNaN(parsed)) {
          return NextResponse.json({ error: "Invalid progress value." }, { status: 400 });
        }
        updateData.progress = Math.min(Math.max(parsed, 0), 99);
      }

      const wantsMetadataEdit =
        title !== undefined || description !== undefined || dueDate !== undefined || assigneeId !== undefined;
      if (wantsMetadataEdit) {
        if (!isCE || task.creatorId !== userId || task.workflowStage !== "INITIATED") {
          return NextResponse.json(
            { error: "Only the creating Construction Engineer can edit draft Work Orders." },
            { status: 403 }
          );
        }
        if (title !== undefined) updateData.title = String(title).trim();
        if (description !== undefined) updateData.description = description ? String(description).trim() : null;
        if (dueDate !== undefined) updateData.dueDate = new Date(dueDate);
        if (assigneeId !== undefined) updateData.assigneeId = assigneeId || null;
      }

      const updated = await prisma.task.update({
        where: { id },
        data: updateData,
        include: {
          assignee: { select: { firstName: true, lastName: true, role: true } },
          creator: { select: { firstName: true, lastName: true, role: true } },
          history: { orderBy: { createdAt: "desc" } },
          comments: { orderBy: { createdAt: "asc" } },
        },
      });
      return NextResponse.json({ task: updated });
    }

    if (!action) {
      return NextResponse.json({ error: "Action is required." }, { status: 400 });
    }

    const stage = task.workflowStage;
    const actorName = `${firstName} ${lastName}`;
    const note = String(body.note || comment || "").trim();
    const notifTitle = `Work Order: ${task.title}`;
    const pageLink = `/dashboard/projects/${task.projectId}`;

    let nextStage: string = stage;
    let nextStatus: OrderStatus = task.status;
    let nextAssigneeId: string | null | undefined = undefined;
    const notificationsToCreate: Array<{ userId: string; title: string; message: string; link: string }> = [];

    switch (action) {
      // Step 1: CE explicitly sends draft Work Order to Site Engineer
      case "submit_to_se": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can send a Work Order to the Site Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "INITIATED") {
          return NextResponse.json(
            { error: `Cannot send: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }

        const projectSEs = task.project.engineers.filter((e) => e.role === Role.SITE_ENGINEER);
        let autoSEId: string | null = null;
        if (task.assigneeId && projectSEs.some((se) => se.id === task.assigneeId)) {
          autoSEId = task.assigneeId;
        } else if (projectSEs.length > 0) {
          autoSEId = projectSEs[0].id;
        } else {
          const fallbackSE = await prisma.user.findFirst({
            where: { role: Role.SITE_ENGINEER, isActive: true, id: { not: task.creatorId } },
            select: { id: true },
          });
          autoSEId = fallbackSE ? fallbackSE.id : null;
        }

        if (!autoSEId) {
          return NextResponse.json(
            { error: "No active Site Engineer found to assign this Work Order. Please assign a Site Engineer to the project first." },
            { status: 400 }
          );
        }

        nextStage = "SE_EXECUTION";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextAssigneeId = autoSEId;

        const targetSEIds = new Set<string>([autoSEId, ...projectSEs.map((e) => e.id)]);
        for (const seId of targetSEIds) {
          notificationsToCreate.push({
            userId: seId,
            title: notifTitle,
            message: `Sent to Site Engineer by ${actorName}. Ready for execution.`,
            link: pageLink,
          });
        }
        break;
      }

      // Step 2: SE marks Work Order completed (result saved for reporting)
      case "se_complete": {
        if (!isSE) {
          return NextResponse.json(
            { error: "Only the Site Engineer can mark a Work Order as completed." },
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
          userId: task.creatorId,
          title: notifTitle,
          message: `Work Order marked completed by Site Engineer (${actorName}). Result saved for reporting.`,
          link: pageLink,
        });
        break;
      }

      default:
        return NextResponse.json(
          { error: "Invalid action. Work Orders follow the CE → SE → Completed workflow." },
          { status: 400 }
        );
    }

    await prisma.$transaction(async (tx) => {
      const result = await tx.task.updateMany({
        where: { id, workflowStage: stage, status: task.status },
        data: {
          workflowStage: nextStage,
          status: nextStatus,
          lastReturnReason: null,
          progress: nextStage === "COMPLETED" ? 100 : task.progress,
          ...(nextAssigneeId !== undefined ? { assigneeId: nextAssigneeId } : {}),
        },
      });

      if (result.count === 0) {
        throw new Error("CONFLICT");
      }

      await tx.taskHistory.create({
        data: {
          taskId: id,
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
    });

    if (action === "submit_to_se") {
      await activateProjectIfPlanning(task.projectId, `Work Order "${task.title}" sent to Site Engineer`);
    } else if (action === "se_complete") {
      await checkAndCompleteProject(task.projectId);
    }

    const freshTask = await prisma.task.findUnique({
      where: { id },
      include: {
        assignee: { select: { firstName: true, lastName: true, role: true } },
        creator: { select: { firstName: true, lastName: true, role: true } },
        history: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ task: freshTask });
  } catch (error: any) {
    if (error?.message === "CONFLICT") {
      return NextResponse.json(
        { error: "This Work Order was modified by another user. Please refresh and try again." },
        { status: 409 }
      );
    }
    console.error("PUT /api/tasks/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/tasks/[id] - Delete unsubmitted DRAFT Work Order
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;

    const canDelete =
      hasGlobalProjectAccess(role) || role === Role.PROJECT_MANAGER || role === Role.CONSTRUCTION_ENGINEER;
    if (!canDelete) {
      return NextResponse.json({ error: "Insufficient permissions to delete work orders." }, { status: 403 });
    }

    const task = await prisma.task.findUnique({
      where: { id },
      include: { project: { select: { managerId: true } } },
    });

    if (!task) {
      return NextResponse.json({ error: "Work order not found." }, { status: 404 });
    }

    const access = await requireProjectAccess(userId, role, task.projectId);
    if (!access.allowed) return access.response;

    if (role === Role.PROJECT_MANAGER && task.project.managerId !== userId) {
      return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
    }

    if (role === Role.CONSTRUCTION_ENGINEER && task.creatorId !== userId) {
      return NextResponse.json({ error: "You can only delete your own draft work orders." }, { status: 403 });
    }

    if (task.workflowStage !== "INITIATED" || task.status !== OrderStatus.DRAFT) {
      return NextResponse.json(
        { error: "Only unsubmitted draft Work Orders can be deleted." },
        { status: 400 }
      );
    }

    await prisma.task.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/tasks/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
