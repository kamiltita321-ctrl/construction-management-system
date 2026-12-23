import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, isExecutive } from "@/lib/auth-server";
import { Role } from "@prisma/client";

function canAccessChangeOrder(
  role: Role,
  userId: string,
  co: {
    requesterId: string;
    project: { managerId: string; engineers: Array<{ id: string }> };
  }
) {
  if (isExecutive(role)) return true;
  if (role === Role.PROJECT_MANAGER) return co.project.managerId === userId || co.requesterId === userId;
  if (role === Role.CONSTRUCTION_ENGINEER || role === Role.SITE_ENGINEER) {
    return co.requesterId === userId || co.project.engineers.some((e) => e.id === userId);
  }
  return co.project.engineers.some((e) => e.id === userId);
}

// GET /api/change-orders/[id]/comments
export async function GET(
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
      include: { project: { include: { engineers: { select: { id: true } } } } },
    });

    if (!co) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }
    if (!canAccessChangeOrder(role as Role, userId, co)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const comments = await prisma.changeOrderComment.findMany({
      where: { changeOrderId: id },
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({ comments });
  } catch (error: any) {
    console.error("GET /api/change-orders/[id]/comments error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/change-orders/[id]/comments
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

    const co = await prisma.changeOrder.findUnique({
      where: { id },
      include: { project: { include: { engineers: { select: { id: true } } } } },
    });

    if (!co) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }
    if (!canAccessChangeOrder(role as Role, userId, co)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const authorName = `${firstName} ${lastName}`;

    const [newComment, historyEntry] = await prisma.$transaction([
      prisma.changeOrderComment.create({
        data: {
          changeOrderId: id,
          authorId: userId,
          authorName,
          authorRole: role,
          content: trimmedContent,
        },
      }),
      prisma.changeOrderHistory.create({
        data: {
          changeOrderId: id,
          fromStage: co.workflowStage,
          toStage: co.workflowStage,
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
    console.error("POST /api/change-orders/[id]/comments error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
