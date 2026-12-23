import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, isExecutive } from "@/lib/auth-server";
import { Role } from "@prisma/client";

function canAccessTaskProject(
  role: Role,
  userId: string,
  task: {
    creatorId: string;
    assigneeId: string | null;
    project: { managerId: string; engineers: Array<{ id: string }> };
  }
) {
  if (isExecutive(role)) return true;
  if (role === Role.PROJECT_MANAGER) return task.project.managerId === userId;
  if (role === Role.CONSTRUCTION_ENGINEER || role === Role.SITE_ENGINEER) {
    return (
      task.creatorId === userId ||
      task.assigneeId === userId ||
      task.project.engineers.some((e) => e.id === userId)
    );
  }
  return task.project.engineers.some((e) => e.id === userId);
}

// GET /api/tasks/[id]/comments - Get all comments for a specific task
export async function GET(
  _req: NextRequest,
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
          include: { engineers: { select: { id: true } } },
        },
      },
    });

    if (!task) {
      return NextResponse.json({ error: "Task not found." }, { status: 404 });
    }

    if (!canAccessTaskProject(role as Role, userId, task)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const comments = await prisma.taskComment.findMany({
      where: { taskId: id },
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({ comments });
  } catch (error: any) {
    console.error("GET /api/tasks/[id]/comments error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/tasks/[id]/comments - Add a new comment to a specific task
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { firstName, lastName, role, userId } = auth.session;
    const { content } = await req.json();

    if (!content || !String(content).trim()) {
      return NextResponse.json({ error: "Comment content cannot be empty." }, { status: 400 });
    }

    const trimmedContent = String(content).trim();

    const task = await prisma.task.findUnique({
      where: { id },
      include: {
        project: {
          include: { engineers: { select: { id: true } } },
        },
      },
    });

    if (!task) {
      return NextResponse.json({ error: "Task not found." }, { status: 404 });
    }

    if (!canAccessTaskProject(role as Role, userId, task)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const authorName = `${firstName} ${lastName}`;

    const [newComment, historyEntry] = await prisma.$transaction([
      prisma.taskComment.create({
        data: {
          taskId: id,
          authorId: userId,
          authorName,
          authorRole: role,
          content: trimmedContent,
        },
      }),
      prisma.taskHistory.create({
        data: {
          taskId: id,
          fromStage: task.workflowStage,
          toStage: task.workflowStage,
          action: "ADD_COMMENT",
          actorId: userId,
          actorName: authorName,
          actorRole: role,
          note: trimmedContent,
        },
      }),
    ]);

    return NextResponse.json({ comment: newComment, historyEntry }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/tasks/[id]/comments error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
