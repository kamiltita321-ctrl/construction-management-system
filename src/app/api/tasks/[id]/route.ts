import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess, requireProjectAccess } from "@/lib/auth-server";
import { Role, OrderStatus } from "@prisma/client";
import { activateProjectIfPlanning, checkAndCompleteProject } from "@/lib/project-status";

// ── Pipeline stage definitions ──
// INITIATED → SE_EXECUTION → CE_QC_REVIEW → PM_APPROVAL → CONSULTANT_REVIEW → COMPLETED
const STAGE_LABELS: Record<string, string> = {
  INITIATED:         "Initiated by CE",
  SE_EXECUTION:      "Site Engineer Execution",
  CE_QC_REVIEW:      "CE Final Technical Check",
  PM_APPROVAL:       "Project Manager Approval",
  CONSULTANT_REVIEW: "Consultant Review",
  COMPLETED:         "Completed",
};

function isExecutive(role: string) {
  return hasGlobalProjectAccess(role);
}

// PUT /api/tasks/[id] - Advance or return Work Order through strict 5-stage pipeline
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;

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
    const isExec = isExecutive(role);

    // Prevent arbitrary status or workflowStage tampering
    if (body.workflowStage !== undefined || body.status !== undefined) {
      return NextResponse.json(
        { error: "Direct status or workflowStage modification is forbidden. Use workflow actions." },
        { status: 400 }
      );
    }

    // Completed Work Orders are strictly immutable
    if (task.workflowStage === "COMPLETED" || task.status === OrderStatus.COMPLETED) {
      return NextResponse.json(
        { error: "This Work Order is already completed and locked." },
        { status: 400 }
      );
    }

    // ── Progress / metadata update (never completes or skips stages) ──
    if (action === "update_progress" || action === "edit" || (!action && progress !== undefined)) {
      const canUpdateProgress =
        isCE || isSE || isPM || role === Role.OFFICE_ENGINEER;

      if (!canUpdateProgress) {
        return NextResponse.json({ error: "Access denied." }, { status: 403 });
      }
      if (isPM && task.project.managerId !== userId) {
        return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
      }

      const updateData: Record<string, unknown> = {};
      if (progress !== undefined) {
        // Never allow progress=100 to bypass Consultant acceptance
        const parsed = parseInt(progress);
        if (isNaN(parsed)) {
          return NextResponse.json({ error: "Invalid progress value." }, { status: 400 });
        }
        updateData.progress = Math.min(Math.max(parsed, 0), 99);
      }

      // Only CE (owner) can edit draft title/description/dueDate while INITIATED
      const wantsMetadataEdit =
        title !== undefined || description !== undefined || dueDate !== undefined || assigneeId !== undefined;
      if (wantsMetadataEdit) {
        if (!isCE || task.creatorId !== userId || task.workflowStage !== "INITIATED") {
          return NextResponse.json(
            { error: "Only the creating Construction Engineer can edit draft Work Order details at the Initiated stage." },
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

    // ── Stage transition actions ──
    if (!action) {
      return NextResponse.json({ error: "Action is required." }, { status: 400 });
    }

    const stage = task.workflowStage;
    const actorName = `${auth.session.firstName} ${auth.session.lastName}`;
    const returnReason = String(body.returnReason || body.rejectionReason || body.note || comment || "").trim();

    // Load task history for self-approval & return routing checks
    const taskHistories = await prisma.taskHistory.findMany({
      where: { taskId: id },
      orderBy: { createdAt: "asc" },
    });

    const getLastActorOfAction = (act: string) => {
      for (let i = taskHistories.length - 1; i >= 0; i--) {
        if (taskHistories[i].action === act) return taskHistories[i].actorId;
      }
      return null;
    };

    // Helper: pick the assigned Site Engineer for this project
    const findProjectSiteEngineerId = async (preferredId?: string | null) => {
      const projectSEs = task.project.engineers.filter((e) => e.role === Role.SITE_ENGINEER);
      if (preferredId && projectSEs.some((se) => se.id === preferredId)) {
        return preferredId;
      }
      if (projectSEs.length > 0) {
        return projectSEs[0].id;
      }
      // Fallback: find any active Site Engineer in the system
      const fallbackSE = await prisma.user.findFirst({
        where: { role: Role.SITE_ENGINEER, isActive: true, id: { not: task.creatorId } },
        select: { id: true },
      });
      return fallbackSE ? fallbackSE.id : null;
    };

    let nextStage: string = stage;
    let nextStatus: OrderStatus = task.status;
    let nextAssigneeId: string | null | undefined = undefined;
    let nextLastReturnReason: string | null = null;
    let notificationsToCreate: Array<{ userId: string; title: string; message: string; link: string }> = [];

    const notifTitle = `Work Order: ${task.title}`;
    const pageLink = `/dashboard/projects/${task.projectId}`;

    switch (action) {
      case "submit_to_se": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can submit a Work Order to the Site Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "INITIATED") {
          return NextResponse.json(
            { error: `Cannot submit: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }

        const autoSEId = await findProjectSiteEngineerId(task.assigneeId);
        if (!autoSEId) {
          return NextResponse.json(
            { error: "No active Site Engineer found to assign this Work Order. Please assign a Site Engineer to the project first." },
            { status: 400 }
          );
        }

        nextStage = "SE_EXECUTION";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextAssigneeId = autoSEId;
        nextLastReturnReason = null;

        const targetSEIds = new Set<string>([autoSEId]);
        for (const e of task.project.engineers) {
          if (e.role === Role.SITE_ENGINEER) targetSEIds.add(e.id);
        }
        for (const seId of targetSEIds) {
          notificationsToCreate.push({
            userId: seId,
            title: notifTitle,
            message: `Assigned to Site Engineer by ${actorName}. Ready for review and execution.`,
            link: pageLink,
          });
        }
        break;
      }

      case "se_submit_to_ce": {
        if (!isSE) {
          return NextResponse.json(
            { error: "Only the Site Engineer can submit back to the Construction Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "SE_EXECUTION") {
          return NextResponse.json(
            { error: `Cannot submit: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (task.creatorId === userId || getLastActorOfAction("submit_to_se") === userId) {
          return NextResponse.json(
            { error: "Self-approval prevention: As the initiator of this Work Order, you cannot submit the Site Engineer step." },
            { status: 403 }
          );
        }

        nextStage = "CE_QC_REVIEW";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextAssigneeId = task.creatorId; // Returns strictly to the Construction Engineer
        nextLastReturnReason = null;

        notificationsToCreate.push({
          userId: task.creatorId,
          title: notifTitle,
          message: `Submitted back by Site Engineer ${actorName}. Awaiting final technical verification.`,
          link: pageLink,
        });
        break;
      }

      case "se_return_to_ce": {
        if (!isSE) {
          return NextResponse.json(
            { error: "Only the Site Engineer can return a Work Order to the Construction Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "SE_EXECUTION") {
          return NextResponse.json(
            { error: `Cannot return: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (!returnReason) {
          return NextResponse.json({ error: "A return reason is required." }, { status: 400 });
        }

        nextStage = "INITIATED";
        nextStatus = OrderStatus.DRAFT;
        nextAssigneeId = task.creatorId; // Returns strictly to the Construction Engineer
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: task.creatorId,
          title: notifTitle,
          message: `Returned by Site Engineer ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      case "ce_approve_to_pm": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can perform final technical verification and forward to the Project Manager." },
            { status: 403 }
          );
        }
        if (stage !== "CE_QC_REVIEW") {
          return NextResponse.json(
            { error: `Cannot verify: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (getLastActorOfAction("se_submit_to_ce") === userId) {
          return NextResponse.json(
            { error: "Self-approval prevention: You submitted the Site Engineer step and cannot perform CE final verification." },
            { status: 403 }
          );
        }

        nextStage = "PM_APPROVAL";
        nextStatus = OrderStatus.PENDING_APPROVAL;
        nextAssigneeId = task.project.managerId;
        nextLastReturnReason = null;

        notificationsToCreate.push({
          userId: task.project.managerId,
          title: notifTitle,
          message: `Final technical verification completed by ${actorName}. Awaiting Project Manager approval.`,
          link: pageLink,
        });
        break;
      }

      case "ce_return_to_se": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can return a Work Order to the Site Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "CE_QC_REVIEW") {
          return NextResponse.json(
            { error: `Cannot return: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (!returnReason) {
          return NextResponse.json({ error: "A return reason is required." }, { status: 400 });
        }

        const prevSEId = getLastActorOfAction("se_submit_to_ce");
        const targetSEId = await findProjectSiteEngineerId(prevSEId);

        nextStage = "SE_EXECUTION";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextAssigneeId = targetSEId;
        nextLastReturnReason = returnReason;

        if (targetSEId) {
          notificationsToCreate.push({
            userId: targetSEId,
            title: notifTitle,
            message: `Returned by Construction Engineer ${actorName}: "${returnReason.substring(0, 120)}"`,
            link: pageLink,
          });
        }
        break;
      }

      case "pm_approve": {
        if (!isPM) {
          return NextResponse.json(
            { error: "Only the Project Manager can approve a Work Order." },
            { status: 403 }
          );
        }
        if (task.project.managerId !== userId) {
          return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
        }
        if (stage !== "PM_APPROVAL") {
          return NextResponse.json(
            { error: `Cannot approve: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (
          task.creatorId === userId ||
          getLastActorOfAction("ce_approve_to_pm") === userId ||
          getLastActorOfAction("se_submit_to_ce") === userId
        ) {
          return NextResponse.json(
            { error: "Self-approval prevention: You cannot approve a step you previously worked on." },
            { status: 403 }
          );
        }

        nextStage = "CONSULTANT_REVIEW";
        nextStatus = OrderStatus.APPROVED;
        nextAssigneeId = null; // Forwarded to Consultant
        nextLastReturnReason = null;

        const execUsers = await prisma.user.findMany({
          where: {
            role: {
              in: [
                Role.SYSTEM_ADMIN,
                Role.GENERAL_MANAGER,
                Role.DEPUTY_GENERAL_MANAGER,
                Role.VP_OF_CONSTRUCTION,
              ],
            },
            isActive: true,
          },
          select: { id: true },
        });
        for (const ex of execUsers) {
          notificationsToCreate.push({
            userId: ex.id,
            title: notifTitle,
            message: `Approved by Project Manager ${actorName}. Forwarded for Consultant review.`,
            link: pageLink,
          });
        }
        break;
      }

      case "pm_reject": {
        if (!isPM) {
          return NextResponse.json(
            { error: "Only the Project Manager can reject a Work Order." },
            { status: 403 }
          );
        }
        if (task.project.managerId !== userId) {
          return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
        }
        if (stage !== "PM_APPROVAL") {
          return NextResponse.json(
            { error: `Cannot reject: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (!returnReason) {
          return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
        }

        nextStage = "INITIATED";
        nextStatus = OrderStatus.REJECTED;
        nextAssigneeId = task.creatorId;
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: task.creatorId,
          title: notifTitle,
          message: `Rejected by Project Manager ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      case "pm_return": {
        if (!isPM) {
          return NextResponse.json(
            { error: "Only the Project Manager can return a Work Order for correction." },
            { status: 403 }
          );
        }
        if (task.project.managerId !== userId) {
          return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
        }
        if (stage !== "PM_APPROVAL") {
          return NextResponse.json(
            { error: `Cannot return: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (!returnReason) {
          return NextResponse.json({ error: "A return reason is required." }, { status: 400 });
        }

        nextStage = "CE_QC_REVIEW";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextAssigneeId = task.creatorId;
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: task.creatorId,
          title: notifTitle,
          message: `Returned for correction by Project Manager ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      case "consultant_accept": {
        if (!isExec) {
          return NextResponse.json(
            { error: "Only Consultant (Leadership) roles can accept a Work Order." },
            { status: 403 }
          );
        }
        if (stage !== "CONSULTANT_REVIEW" || task.status !== OrderStatus.APPROVED) {
          return NextResponse.json(
            { error: "Only Project Manager approved Work Orders in Consultant Review can be accepted." },
            { status: 400 }
          );
        }
        if (
          getLastActorOfAction("pm_approve") === userId ||
          task.creatorId === userId
        ) {
          return NextResponse.json(
            { error: "Self-approval prevention: You cannot accept a Work Order you previously created or approved." },
            { status: 403 }
          );
        }

        nextStage = "COMPLETED";
        nextStatus = OrderStatus.COMPLETED;
        nextLastReturnReason = null;

        notificationsToCreate.push({
          userId: task.creatorId,
          title: notifTitle,
          message: `Accepted and completed by Consultant ${actorName}.`,
          link: pageLink,
        });
        if (task.project.managerId !== task.creatorId) {
          notificationsToCreate.push({
            userId: task.project.managerId,
            title: notifTitle,
            message: `Accepted and completed by Consultant ${actorName}.`,
            link: pageLink,
          });
        }
        break;
      }

      case "consultant_reject": {
        if (!isExec) {
          return NextResponse.json(
            { error: "Only Consultant (Leadership) roles can reject a Work Order." },
            { status: 403 }
          );
        }
        if (stage !== "CONSULTANT_REVIEW" || task.status !== OrderStatus.APPROVED) {
          return NextResponse.json(
            { error: "Only Project Manager approved Work Orders in Consultant Review can be rejected." },
            { status: 400 }
          );
        }
        if (!returnReason) {
          return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
        }

        nextStage = "PM_APPROVAL";
        nextStatus = OrderStatus.PENDING_APPROVAL;
        nextAssigneeId = task.project.managerId;
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: task.project.managerId,
          title: notifTitle,
          message: `Rejected by Consultant ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      default:
        return NextResponse.json({ error: "Unknown workflow action." }, { status: 400 });
    }

    // ── Commit atomically with audit history & notifications (optimistic stage guard, no `include` inside TiDB tx) ──
    await prisma.$transaction(async (tx) => {
      const result = await tx.task.updateMany({
        where: { id, workflowStage: stage, status: task.status },
        data: {
          workflowStage: nextStage,
          status: nextStatus,
          lastReturnReason: nextLastReturnReason,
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
          note: returnReason || null,
        },
      });

      if (notificationsToCreate.length > 0) {
        await tx.notification.createMany({
          data: notificationsToCreate,
        });
      }
    });

    // Automatic project status lifecycle
    if (action === "submit_to_se") {
      await activateProjectIfPlanning(task.projectId, `Work Order "${task.title}" submitted to Site Engineer`);
    } else if (action === "consultant_accept" || action === "pm_reject") {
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

// DELETE /api/tasks/[id] - Only allow deleting unsubmitted DRAFT Work Orders to protect audit integrity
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
      isExecutive(role) || role === Role.PROJECT_MANAGER || role === Role.CONSTRUCTION_ENGINEER;

    if (!canDelete) {
      return NextResponse.json(
        { error: "Insufficient permissions to delete work orders." },
        { status: 403 }
      );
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
        { error: "Only unsubmitted draft Work Orders can be deleted to preserve audit trail integrity." },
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
