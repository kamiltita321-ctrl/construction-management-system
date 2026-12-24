import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess, requireProjectAccess } from "@/lib/auth-server";
import { Role, OrderStatus } from "@prisma/client";
import { evaluateBudgetGate } from "@/lib/change-order-utils";
import { checkAndCompleteProject } from "@/lib/project-status";

// Pipeline: INITIATED → SE_EXECUTION → CE_QC → PM_APPROVAL → CONSULTANT_REVIEW → COMPLETED
const STAGE_LABELS: Record<string, string> = {
  INITIATED:         "Initiated by CE",
  SE_EXECUTION:      "Site Engineer Review",
  CE_QC:             "CE Final Check",
  PM_APPROVAL:       "Project Manager Approval",
  CONSULTANT_REVIEW: "Consultant Review",
  COMPLETED:         "Completed",
};

function canAccessChangeOrder(
  role: Role,
  userId: string,
  co: {
    project: { managerId: string; engineers: Array<{ id: string }> };
  }
) {
  if (hasGlobalProjectAccess(role)) return true;
  if (role === Role.PROJECT_MANAGER) return co.project.managerId === userId;
  return co.project.engineers.some((e) => e.id === userId);
}

// GET /api/change-orders/[id] - Fetch single change order with full details (authorized)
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

// PUT /api/change-orders/[id] - Advance or return Change Order through strict 5-stage pipeline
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

    // Prevent arbitrary status or workflowStage tampering
    if (body.workflowStage !== undefined || body.status !== undefined) {
      return NextResponse.json(
        { error: "Direct status or workflowStage modification is forbidden. Use workflow actions." },
        { status: 400 }
      );
    }

    // Prevent bypassing the dedicated validated letter upload endpoint
    if (action === "attach_letter") {
      return NextResponse.json(
        { error: "Use POST /api/change-orders/[id]/letter to upload a consultant request letter file." },
        { status: 400 }
      );
    }

    // Prevent bypassing the 5-stage pipeline via executive_approve
    if (action === "executive_approve") {
      return NextResponse.json(
        { error: "Direct executive approval is disabled. Change Orders must follow the 5-stage approval pipeline." },
        { status: 403 }
      );
    }

    if (!action) {
      return NextResponse.json({ error: "Action is required." }, { status: 400 });
    }

    const isCE = role === Role.CONSTRUCTION_ENGINEER;
    const isSE = role === Role.SITE_ENGINEER;
    const isPM = role === Role.PROJECT_MANAGER;
    const isExec = hasGlobalProjectAccess(role);

    const co = await prisma.changeOrder.findUnique({
      where: { id },
      include: {
        project: {
          include: {
            engineers: { select: { id: true, role: true } },
          },
        },
      },
    });

    if (!co) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }

    const access = await requireProjectAccess(userId, role, co.projectId);
    if (!access.allowed) return access.response;

    const stage = co.workflowStage;

    // Completed Change Orders are strictly immutable
    if (stage === "COMPLETED" || co.status === OrderStatus.COMPLETED) {
      return NextResponse.json(
        { error: "This Change Order is already completed and locked." },
        { status: 400 }
      );
    }

    const actorName = `${firstName} ${lastName}`;
    const returnReason = String(
      body.returnReason || body.rejectionReason || body.note || body.comment || ""
    ).trim();

    // Load immutable audit history for self-approval checks
    const coHistories = await prisma.changeOrderHistory.findMany({
      where: { changeOrderId: id },
      orderBy: { createdAt: "asc" },
    });

    const getLastActorOfAction = (act: string) => {
      for (let i = coHistories.length - 1; i >= 0; i--) {
        if (coHistories[i].action === act) return coHistories[i].actorId;
      }
      return null;
    };

    const findProjectSiteEngineers = () =>
      co.project.engineers.filter((e) => e.role === Role.SITE_ENGINEER);

    const notifTitle = `Change Order: ${co.title}`;
    const pageLink = `/dashboard/projects/${co.projectId}`;

    let nextStage: string = stage;
    let nextStatus: OrderStatus = co.status;
    let nextApproverId: string | null | undefined = undefined;
    let nextRejectionReason: string | null = co.rejectionReason;
    let nextLastReturnReason: string | null = null;
    let needsBudgetRevalidation = false;
    let notificationsToCreate: Array<{ userId: string; title: string; message: string; link: string }> = [];

    switch (action) {
      // CE submits to Site Engineer (requires consultant request letter + budget gate)
      case "submit_to_se": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can submit a Change Order to the Site Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "INITIATED") {
          return NextResponse.json(
            { error: `Cannot submit: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (!co.requestLetterUrl) {
          return NextResponse.json(
            {
              error: "A consultant request letter must be uploaded before submitting this Change Order.",
              code: "LETTER_REQUIRED",
            },
            { status: 422 }
          );
        }

        const projectSEs = findProjectSiteEngineers();
        if (projectSEs.length === 0) {
          return NextResponse.json(
            { error: "No Site Engineer is assigned to this project. Please assign a Site Engineer first." },
            { status: 400 }
          );
        }

        nextStage = "SE_EXECUTION";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextRejectionReason = null;
        nextLastReturnReason = null;
        needsBudgetRevalidation = true;

        for (const se of projectSEs) {
          notificationsToCreate.push({
            userId: se.id,
            title: notifTitle,
            message: `Submitted by Construction Engineer ${actorName}. Ready for Site Engineer review.`,
            link: pageLink,
          });
        }
        break;
      }

      // SE submits back to CE for final QC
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
        if (co.requesterId === userId || getLastActorOfAction("submit_to_se") === userId) {
          return NextResponse.json(
            { error: "Self-approval prevention: As the initiator of this Change Order, you cannot submit the Site Engineer review." },
            { status: 403 }
          );
        }

        nextStage = "CE_QC";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextLastReturnReason = null;

        notificationsToCreate.push({
          userId: co.requesterId,
          title: notifTitle,
          message: `Reviewed by Site Engineer ${actorName}. Awaiting CE final technical verification.`,
          link: pageLink,
        });
        break;
      }

      // SE returns to CE for rework (reason required)
      case "se_return_to_ce": {
        if (!isSE) {
          return NextResponse.json(
            { error: "Only the Site Engineer can return a Change Order to the Construction Engineer." },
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
        nextRejectionReason = returnReason;
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: co.requesterId,
          title: notifTitle,
          message: `Returned by Site Engineer ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      // CE submits final QC to PM (requires letter + budget gate)
      case "ce_approve_to_pm": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can forward a Change Order to the Project Manager." },
            { status: 403 }
          );
        }
        if (stage !== "CE_QC") {
          return NextResponse.json(
            { error: `Cannot submit: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (getLastActorOfAction("se_submit_to_ce") === userId) {
          return NextResponse.json(
            { error: "Self-approval prevention: You submitted the Site Engineer step and cannot perform CE final QC." },
            { status: 403 }
          );
        }
        if (!co.requestLetterUrl) {
          return NextResponse.json(
            {
              error: "A consultant request letter must be uploaded before forwarding to the Project Manager.",
              code: "LETTER_REQUIRED",
            },
            { status: 422 }
          );
        }

        nextStage = "PM_APPROVAL";
        nextStatus = OrderStatus.PENDING_APPROVAL;
        nextRejectionReason = null;
        nextLastReturnReason = null;
        needsBudgetRevalidation = true;

        notificationsToCreate.push({
          userId: co.project.managerId,
          title: notifTitle,
          message: `Final technical check completed by ${actorName}. Awaiting Project Manager approval.`,
          link: pageLink,
        });
        break;
      }

      // CE returns from QC to SE (reason required)
      case "ce_return_to_se": {
        if (!isCE) {
          return NextResponse.json(
            { error: "Only the Construction Engineer can return a Change Order to the Site Engineer." },
            { status: 403 }
          );
        }
        if (stage !== "CE_QC") {
          return NextResponse.json(
            { error: `Cannot return: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (!returnReason) {
          return NextResponse.json({ error: "A return reason is required." }, { status: 400 });
        }

        nextStage = "SE_EXECUTION";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextRejectionReason = returnReason;
        nextLastReturnReason = returnReason;

        for (const se of findProjectSiteEngineers()) {
          notificationsToCreate.push({
            userId: se.id,
            title: notifTitle,
            message: `Returned by Construction Engineer ${actorName}: "${returnReason.substring(0, 120)}"`,
            link: pageLink,
          });
        }
        break;
      }

      // PM approves → Consultant (requires letter + budget gate + assigned PM)
      case "pm_approve": {
        if (!isPM) {
          return NextResponse.json(
            { error: "Only the Project Manager can approve a Change Order." },
            { status: 403 }
          );
        }
        if (co.project.managerId !== userId) {
          return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
        }
        if (stage !== "PM_APPROVAL") {
          return NextResponse.json(
            { error: `Cannot approve: current stage is "${STAGE_LABELS[stage] || stage}".` },
            { status: 400 }
          );
        }
        if (
          co.requesterId === userId ||
          getLastActorOfAction("ce_approve_to_pm") === userId ||
          getLastActorOfAction("se_submit_to_ce") === userId
        ) {
          return NextResponse.json(
            { error: "Self-approval prevention: You cannot approve a Change Order step you previously worked on." },
            { status: 403 }
          );
        }
        if (!co.requestLetterUrl) {
          return NextResponse.json(
            {
              error: "A consultant request letter must be attached before forwarding to the Consultant.",
              code: "LETTER_REQUIRED",
            },
            { status: 422 }
          );
        }

        nextStage = "CONSULTANT_REVIEW";
        nextStatus = OrderStatus.APPROVED;
        nextApproverId = userId;
        nextRejectionReason = null;
        nextLastReturnReason = null;
        needsBudgetRevalidation = true;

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

      // PM rejects and sends back to CE (reason required)
      case "pm_reject": {
        if (!isPM) {
          return NextResponse.json(
            { error: "Only the Project Manager can reject a Change Order." },
            { status: 403 }
          );
        }
        if (co.project.managerId !== userId) {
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
        nextRejectionReason = returnReason;
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: co.requesterId,
          title: notifTitle,
          message: `Rejected by Project Manager ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      // PM returns to CE for correction (reason required)
      case "pm_return": {
        if (!isPM) {
          return NextResponse.json(
            { error: "Only the Project Manager can return a Change Order for correction." },
            { status: 403 }
          );
        }
        if (co.project.managerId !== userId) {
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

        nextStage = "CE_QC";
        nextStatus = OrderStatus.IN_PROGRESS;
        nextRejectionReason = returnReason;
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: co.requesterId,
          title: notifTitle,
          message: `Returned for correction by Project Manager ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      // Consultant accepts (executive roles only, must be PM APPROVED)
      case "consultant_accept": {
        if (!isExec) {
          return NextResponse.json(
            { error: "Only Consultant (Leadership) roles can accept a Change Order." },
            { status: 403 }
          );
        }
        if (stage !== "CONSULTANT_REVIEW" || co.status !== OrderStatus.APPROVED) {
          return NextResponse.json(
            { error: "Only Project Manager approved Change Orders in Consultant Review can be accepted." },
            { status: 400 }
          );
        }
        if (getLastActorOfAction("pm_approve") === userId || co.requesterId === userId) {
          return NextResponse.json(
            { error: "Self-approval prevention: You cannot accept a Change Order you previously created or approved." },
            { status: 403 }
          );
        }

        nextStage = "COMPLETED";
        nextStatus = OrderStatus.COMPLETED;
        nextApproverId = userId;
        nextRejectionReason = null;
        nextLastReturnReason = null;

        notificationsToCreate.push({
          userId: co.requesterId,
          title: notifTitle,
          message: `Accepted and completed by Consultant ${actorName}.`,
          link: pageLink,
        });
        if (co.project.managerId !== co.requesterId) {
          notificationsToCreate.push({
            userId: co.project.managerId,
            title: notifTitle,
            message: `Accepted and completed by Consultant ${actorName}.`,
            link: pageLink,
          });
        }
        break;
      }

      // Consultant rejects — returns to PM (reason required)
      case "consultant_reject": {
        if (!isExec) {
          return NextResponse.json(
            { error: "Only Consultant (Leadership) roles can reject a Change Order." },
            { status: 403 }
          );
        }
        if (stage !== "CONSULTANT_REVIEW" || co.status !== OrderStatus.APPROVED) {
          return NextResponse.json(
            { error: "Only Project Manager approved Change Orders in Consultant Review can be rejected." },
            { status: 400 }
          );
        }
        if (!returnReason) {
          return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
        }

        nextStage = "PM_APPROVAL";
        nextStatus = OrderStatus.PENDING_APPROVAL;
        nextRejectionReason = returnReason;
        nextLastReturnReason = returnReason;

        notificationsToCreate.push({
          userId: co.project.managerId,
          title: notifTitle,
          message: `Rejected by Consultant ${actorName}: "${returnReason.substring(0, 120)}"`,
          link: pageLink,
        });
        break;
      }

      default:
        return NextResponse.json({ error: "Unknown workflow action." }, { status: 400 });
    }

    // Commit atomically with optional 25% budget gate re-validation & optimistic stage lock
    const txResult = await prisma.$transaction(async (tx) => {
      if (needsBudgetRevalidation) {
        const otherCOs = await tx.changeOrder.aggregate({
          where: {
            projectId: co.projectId,
            id: { not: id },
            status: {
              in: [
                OrderStatus.DRAFT,
                OrderStatus.PENDING_APPROVAL,
                OrderStatus.APPROVED,
                OrderStatus.IN_PROGRESS,
                OrderStatus.COMPLETED,
              ],
            },
          },
          _sum: { estimatedCost: true },
        });
        const gate = evaluateBudgetGate(
          co.project.budget,
          otherCOs._sum.estimatedCost || 0,
          co.estimatedCost
        );
        if (!gate.allowed) {
          await tx.changeOrderHistory.create({
            data: {
              changeOrderId: id,
              fromStage: stage,
              toStage: stage,
              action: "BUDGET_GATE_DENIED",
              actorId: userId,
              actorName,
              actorRole: role,
              note: gate.error || "Exceeded 25% budget threshold.",
            },
          });
          return { denied: true as const, gate };
        }
      }

      const updated = await tx.changeOrder.updateMany({
        where: { id, workflowStage: stage, status: co.status },
        data: {
          workflowStage: nextStage,
          status: nextStatus,
          rejectionReason: nextRejectionReason,
          lastReturnReason: nextLastReturnReason,
          ...(nextApproverId !== undefined ? { approverId: nextApproverId } : {}),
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
          note: returnReason || null,
        },
      });

      if (notificationsToCreate.length > 0) {
        await tx.notification.createMany({ data: notificationsToCreate });
      }

      return { denied: false as const, conflict: false as const };
    });

    if ("denied" in txResult && txResult.denied) {
      return NextResponse.json(
        {
          error: txResult.gate.error,
          code: "BUDGET_GATE_EXCEEDED",
          threshold: txResult.gate.threshold,
          existing: txResult.gate.existingTotal,
          requested: txResult.gate.requestedAmount,
          total: txResult.gate.projectedTotal,
        },
        { status: 422 }
      );
    }

    if ("conflict" in txResult && txResult.conflict) {
      return NextResponse.json(
        { error: "This Change Order was modified by another user. Please refresh and try again." },
        { status: 409 }
      );
    }

    // Check automatic project completion when CO reaches a terminal state
    if (action === "consultant_accept" || action === "pm_reject") {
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

// DELETE /api/change-orders/[id] - Only unsubmitted DRAFT Change Orders by creator (preserves audit trail)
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

    if (role !== Role.CONSTRUCTION_ENGINEER || co.requesterId !== userId) {
      return NextResponse.json(
        { error: "Only the creating Construction Engineer can delete a draft Change Order." },
        { status: 403 }
      );
    }

    if (co.workflowStage !== "INITIATED" || co.status !== OrderStatus.DRAFT) {
      return NextResponse.json(
        { error: "Only unsubmitted draft Change Orders can be deleted to preserve audit trail integrity." },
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
