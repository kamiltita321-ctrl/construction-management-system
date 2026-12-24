import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess, requireProjectAccess } from "@/lib/auth-server";
import { Role } from "@prisma/client";
import { checkAndCompleteProject } from "@/lib/project-status";

const STAGE_LABELS: Record<string, string> = {
  REQUESTED: "Requested by CE",
  PM_APPROVED: "PM Approved",
  UNDER_INSPECTION: "Under Inspection (Consultant)",
  COMPLETED: "Completed",
};

const VALID_FINAL_OUTCOMES = ["PASSED", "FAILED", "CONDITIONAL"];

// GET /api/projects/[id]/inspections - Authorized list of inspection requests & records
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

    const access = await requireProjectAccess(userId, role, id);
    if (!access.allowed) return access.response;

    const canView =
      hasGlobalProjectAccess(role) ||
      (role === Role.PROJECT_MANAGER && project.managerId === userId) ||
      project.engineers.some((e) => e.id === userId);

    if (!canView) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const inspections = await prisma.inspectionRecord.findMany({
      where: { projectId: id },
      include: {
        conductedBy: { select: { firstName: true, lastName: true, role: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ inspections });
  } catch (error: any) {
    console.error("GET /api/projects/[id]/inspections error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/projects/[id]/inspections - Create inspection request (Construction Engineer ONLY)
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { userId, role, firstName, lastName } = auth.session;

    // Strict rule: ONLY the Construction Engineer can request / create an inspection
    if (role !== Role.CONSTRUCTION_ENGINEER) {
      return NextResponse.json(
        { error: "Only the Construction Engineer can create an inspection request." },
        { status: 403 }
      );
    }

    const project = await prisma.project.findUnique({
      where: { id },
      select: { id: true, name: true, managerId: true },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }

    const access = await requireProjectAccess(userId, role, id);
    if (!access.allowed) return access.response;

    const body = await req.json();
    const { inspectionType, inspectorName, inspectionDate, area, followUpDate, findings } = body;

    if (
      !inspectionType ||
      !String(inspectionType).trim() ||
      !inspectorName ||
      !String(inspectorName).trim() ||
      !inspectionDate ||
      !area ||
      !String(area).trim()
    ) {
      return NextResponse.json(
        { error: "Missing required fields: inspectionType, inspectorName, inspectionDate, area" },
        { status: 400 }
      );
    }

    const parsedDate = new Date(inspectionDate);
    if (isNaN(parsedDate.getTime())) {
      return NextResponse.json({ error: "Invalid inspectionDate value." }, { status: 400 });
    }

    const parsedFollowUp = followUpDate ? new Date(followUpDate) : null;
    if (followUpDate && (!parsedFollowUp || isNaN(parsedFollowUp.getTime()))) {
      return NextResponse.json({ error: "Invalid followUpDate value." }, { status: 400 });
    }

    // Create record with PENDING outcome and REQUESTED stage (cannot be overridden on create)
    const createdId = await prisma.$transaction(async (tx) => {
      const created = await tx.inspectionRecord.create({
        data: {
          inspectionType: String(inspectionType).trim(),
          inspectorName: String(inspectorName).trim(),
          inspectionDate: parsedDate,
          area: String(area).trim(),
          outcome: "PENDING",
          followUpDate: parsedFollowUp,
          findings: findings ? String(findings).trim() : null,
          workflowStage: "REQUESTED",
          projectId: id,
          conductedById: userId,
        },
        select: { id: true },
      });

      await tx.notification.create({
        data: {
          userId: project.managerId,
          title: `Inspection Request: ${String(inspectionType).replace(/_/g, " ")}`,
          message: `Requested by Construction Engineer ${firstName} ${lastName} for area "${String(area).trim()}". Awaiting PM approval.`,
          link: `/dashboard/projects/${id}`,
        },
      });

      return created.id;
    });

    const inspection = await prisma.inspectionRecord.findUnique({
      where: { id: createdId },
      include: {
        conductedBy: { select: { firstName: true, lastName: true, role: true } },
      },
    });

    return NextResponse.json({ inspection }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/projects/[id]/inspections error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PATCH /api/projects/[id]/inspections - Strict sequential workflow transitions
// REQUESTED (CE) -> PM_APPROVED (PM) -> UNDER_INSPECTION (Consultant/Head Office) -> COMPLETED (Office Engineer)
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { role, userId, firstName, lastName } = auth.session;
    const body = await req.json();
    const { inspectionId, action, outcome, findings } = body;

    if (!inspectionId || !action) {
      return NextResponse.json({ error: "Missing inspectionId or action" }, { status: 400 });
    }

    const inspection = await prisma.inspectionRecord.findUnique({
      where: { id: inspectionId },
      include: {
        project: {
          select: {
            id: true,
            managerId: true,
            engineers: { select: { id: true, role: true } },
          },
        },
      },
    });

    if (!inspection || inspection.projectId !== id) {
      return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
    }

    const stage = inspection.workflowStage;
    if (stage === "COMPLETED") {
      return NextResponse.json(
        { error: "This inspection is already completed and locked." },
        { status: 400 }
      );
    }

    const isPM = role === Role.PROJECT_MANAGER;
    const isExec = hasGlobalProjectAccess(role);
    const isOE = role === Role.OFFICE_ENGINEER;
    const actorName = `${firstName} ${lastName}`;
    const pageLink = `/dashboard/projects/${id}`;
    const notifTitle = `Inspection: ${inspection.inspectionType.replace(/_/g, " ")} (${inspection.area})`;

    let updateData: Record<string, unknown> = {};
    const notificationsToCreate: Array<{ userId: string; title: string; message: string; link: string }> = [];

    if (action === "PM_APPROVE") {
      if (!isPM) {
        return NextResponse.json(
          { error: "Only the Project Manager can approve inspection requests." },
          { status: 403 }
        );
      }
      if (inspection.project.managerId !== userId) {
        return NextResponse.json(
          { error: "You do not manage this project." },
          { status: 403 }
        );
      }
      if (stage !== "REQUESTED") {
        return NextResponse.json(
          { error: `Cannot approve: current stage is "${STAGE_LABELS[stage] || stage}".` },
          { status: 400 }
        );
      }
      updateData = { workflowStage: "PM_APPROVED" };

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
          message: `Approved by Project Manager ${actorName}. Ready for Consultant inspection review.`,
          link: pageLink,
        });
      }
    } else if (action === "START_INSPECTION") {
      if (!isExec) {
        return NextResponse.json(
          { error: "Only Consultant (Head Office) roles can perform inspection review." },
          { status: 403 }
        );
      }
      if (stage !== "PM_APPROVED") {
        return NextResponse.json(
          { error: `Cannot start inspection review: current stage is "${STAGE_LABELS[stage] || stage}".` },
          { status: 400 }
        );
      }
      updateData = { workflowStage: "UNDER_INSPECTION" };

      const officeEngineers = inspection.project.engineers.filter(
        (e) => e.role === Role.OFFICE_ENGINEER
      );
      if (officeEngineers.length > 0) {
        for (const oe of officeEngineers) {
          notificationsToCreate.push({
            userId: oe.id,
            title: notifTitle,
            message: `Consultant review initiated by ${actorName}. Ready for Office Engineer to encode final result.`,
            link: pageLink,
          });
        }
      } else {
        const fallbackOEs = await prisma.user.findMany({
          where: { role: Role.OFFICE_ENGINEER, isActive: true },
          select: { id: true },
        });
        for (const oe of fallbackOEs) {
          notificationsToCreate.push({
            userId: oe.id,
            title: notifTitle,
            message: `Consultant review initiated by ${actorName}. Ready for Office Engineer to encode final result.`,
            link: pageLink,
          });
        }
      }
    } else if (action === "ENCODE_RESULT") {
      if (!isOE) {
        return NextResponse.json(
          { error: "Only the Office Engineer can encode final inspection results." },
          { status: 403 }
        );
      }
      if (stage !== "UNDER_INSPECTION") {
        return NextResponse.json(
          { error: `Cannot encode result: current stage is "${STAGE_LABELS[stage] || stage}".` },
          { status: 400 }
        );
      }
      if (!outcome || !VALID_FINAL_OUTCOMES.includes(String(outcome))) {
        return NextResponse.json(
          { error: `Invalid outcome. Must be one of: ${VALID_FINAL_OUTCOMES.join(", ")}` },
          { status: 400 }
        );
      }
      updateData = {
        workflowStage: "COMPLETED",
        outcome: String(outcome),
        findings: findings !== undefined ? String(findings).trim() || inspection.findings : inspection.findings,
      };

      notificationsToCreate.push({
        userId: inspection.conductedById,
        title: notifTitle,
        message: `Final inspection result encoded as ${outcome} by Office Engineer ${actorName}.`,
        link: pageLink,
      });
      if (inspection.project.managerId !== inspection.conductedById) {
        notificationsToCreate.push({
          userId: inspection.project.managerId,
          title: notifTitle,
          message: `Final inspection result encoded as ${outcome} by Office Engineer ${actorName}.`,
          link: pageLink,
        });
      }
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }

    // Optimistic stage guard inside TiDB-safe transaction (no `include` inside tx)
    const count = await prisma.$transaction(async (tx) => {
      const result = await tx.inspectionRecord.updateMany({
        where: { id: inspectionId, projectId: id, workflowStage: stage },
        data: updateData,
      });
      if (result.count === 0) return 0;
      if (notificationsToCreate.length > 0) {
        await tx.notification.createMany({ data: notificationsToCreate });
      }
      return result.count;
    });

    if (count === 0) {
      return NextResponse.json(
        { error: "This inspection was modified by another user. Please refresh and try again." },
        { status: 409 }
      );
    }

    if (action === "ENCODE_RESULT") {
      await checkAndCompleteProject(id);
    }

    const updated = await prisma.inspectionRecord.findUnique({
      where: { id: inspectionId },
      include: { conductedBy: { select: { firstName: true, lastName: true, role: true } } },
    });

    return NextResponse.json({ inspection: updated });
  } catch (error: any) {
    console.error("PATCH /api/projects/[id]/inspections error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
