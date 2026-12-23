import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth } from "@/lib/auth-server";
import { Role, OrderStatus } from "@prisma/client";

// GET /api/tasks - List tasks with pending stage counters
export async function GET() {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;
    let whereClause: Record<string, unknown> = {};

    // CE, OE, and SE see tasks for projects they are engineers on (or created/assigned)
    const isFieldEngineer =
      role === Role.CONSTRUCTION_ENGINEER ||
      role === Role.OFFICE_ENGINEER ||
      role === Role.SITE_ENGINEER;

    if (isFieldEngineer) {
      whereClause = {
        OR: [
          { project: { engineers: { some: { id: userId } } } },
          { creatorId: userId },
          { assigneeId: userId },
        ],
      };
    } else if (role === Role.PROJECT_MANAGER) {
      whereClause = { project: { managerId: userId } };
    }

    const tasks = await prisma.task.findMany({
      where: whereClause,
      include: {
        project: { select: { name: true, code: true } },
        assignee: { select: { firstName: true, lastName: true, role: true } },
        creator: { select: { firstName: true, lastName: true, role: true } },
      },
      orderBy: { dueDate: "asc" },
    });

    const pendingCounts: Record<string, number> = {
      INITIATED: 0,
      SE_EXECUTION: 0,
      CE_QC_REVIEW: 0,
      PM_APPROVAL: 0,
      CONSULTANT_REVIEW: 0,
      COMPLETED: 0,
      REJECTED: 0,
    };

    for (const t of tasks) {
      if (t.status === OrderStatus.REJECTED) {
        pendingCounts.REJECTED += 1;
      } else if (pendingCounts[t.workflowStage] !== undefined) {
        pendingCounts[t.workflowStage] += 1;
      }
    }

    return NextResponse.json({ tasks, pendingCounts });
  } catch (error: any) {
    console.error("GET /api/tasks error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/tasks - Create Work Order (Construction Engineer ONLY per workflow spec)
export async function POST(req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId, firstName, lastName } = auth.session;

    // Strict spec enforcement: ONLY the Construction Engineer can create a Work Order
    if (role !== Role.CONSTRUCTION_ENGINEER) {
      return NextResponse.json(
        { error: "Only the Construction Engineer can create a Work Order." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { title, description, dueDate, projectId, assigneeId, type } = body;

    if (!title || !String(title).trim() || !dueDate || !projectId) {
      return NextResponse.json(
        { error: "Missing required fields: title, dueDate, projectId" },
        { status: 400 }
      );
    }

    const parsedDueDate = new Date(dueDate);
    if (isNaN(parsedDueDate.getTime())) {
      return NextResponse.json(
        { error: "Invalid dueDate value." },
        { status: 400 }
      );
    }

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: { engineers: { select: { id: true, role: true } } },
    });
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    // If assigneeId is supplied, ensure it refers to a Site Engineer on this project (or any active SE)
    let resolvedAssigneeId: string | null = null;
    if (assigneeId) {
      const targetUser = await prisma.user.findUnique({
        where: { id: assigneeId },
        select: { id: true, role: true, isActive: true },
      });
      if (!targetUser || !targetUser.isActive) {
        return NextResponse.json({ error: "Selected assignee not found or inactive." }, { status: 400 });
      }
      if (targetUser.role !== Role.SITE_ENGINEER) {
        return NextResponse.json(
          { error: "Work Orders can only be assigned to a Site Engineer." },
          { status: 400 }
        );
      }
      if (targetUser.id === userId) {
        return NextResponse.json(
          { error: "You cannot assign a Work Order to yourself." },
          { status: 400 }
        );
      }
      resolvedAssigneeId = targetUser.id;
    }

    const actorName = `${firstName} ${lastName}`;

    // Atomic creation + initial immutable audit log entry
    const task = await prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          title: String(title).trim(),
          description: description ? String(description).trim() : null,
          dueDate: parsedDueDate,
          projectId,
          assigneeId: resolvedAssigneeId,
          creatorId: userId,
          status: OrderStatus.DRAFT,
          type: type === "CHANGE_ORDER_TASK" ? "CHANGE_ORDER_TASK" : "WORK_ORDER",
          progress: 0,
          workflowStage: "INITIATED",
        },
        include: {
          assignee: { select: { firstName: true, lastName: true, role: true } },
          creator: { select: { firstName: true, lastName: true, role: true } },
          history: { orderBy: { createdAt: "desc" } },
          comments: { orderBy: { createdAt: "asc" } },
        },
      });

      await tx.taskHistory.create({
        data: {
          taskId: created.id,
          fromStage: "INITIATED",
          toStage: "INITIATED",
          action: "CREATE",
          actorId: userId,
          actorName,
          actorRole: role,
          note: "Work Order created.",
        },
      });

      const withHistory = await tx.task.findUnique({
        where: { id: created.id },
        include: {
          project: { select: { name: true, code: true } },
          assignee: { select: { firstName: true, lastName: true, role: true } },
          creator: { select: { firstName: true, lastName: true, role: true } },
          history: { orderBy: { createdAt: "desc" } },
          comments: { orderBy: { createdAt: "asc" } },
        },
      });

      return withHistory!;
    });

    return NextResponse.json({ task }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/tasks error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
