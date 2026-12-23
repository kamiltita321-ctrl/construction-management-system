import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, isExecutive } from "@/lib/auth-server";
import { Role, OrderStatus } from "@prisma/client";

// GET /api/notifications - Get role-scoped system alerts + persisted workflow notifications
export async function GET(_req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;
    const isFieldEngineer =
      role === Role.OFFICE_ENGINEER ||
      role === Role.CONSTRUCTION_ENGINEER ||
      role === Role.SITE_ENGINEER;
    const isExec = isExecutive(role as Role);

    const alerts: Array<{
      id: string;
      type: string;
      title: string;
      message: string;
      date: string;
      link?: string | null;
      isPersisted?: boolean;
    }> = [];

    // 1. Persisted workflow notifications from DB (highest priority — shown first)
    const dbNotifications = await prisma.notification.findMany({
      where: { userId, isRead: false },
      orderBy: { createdAt: "desc" },
      take: 30,
    });

    dbNotifications.forEach((n) => {
      alerts.push({
        id: n.id,
        type: "WORKFLOW_NOTIFICATION",
        title: n.title,
        message: n.message,
        date: n.createdAt.toISOString(),
        link: n.link,
        isPersisted: true,
      });
    });

    // 2. Low stock alerts (Executives & Project Managers only)
    if (isExec || role === Role.PROJECT_MANAGER) {
      const lowStockMaterials = await prisma.material.findMany({
        where: {
          stockCount: {
            lte: prisma.material.fields.minStock,
          },
        },
        select: { id: true, name: true, stockCount: true, unit: true },
      });

      lowStockMaterials.forEach((m) => {
        alerts.push({
          id: `low-stock-${m.id}`,
          type: "INVENTORY_ALERT",
          title: "Low Stock Alert",
          message: `Material "${m.name}" is below safety threshold levels. Current: ${m.stockCount} ${m.unit}`,
          date: new Date().toISOString(),
          link: "/dashboard/inventory",
          isPersisted: false,
        });
      });
    }

    // 3. Pending Change Orders (Executives or PM of the project)
    let pendingCOQuery: Record<string, unknown> | undefined = undefined;
    if (role === Role.PROJECT_MANAGER) {
      pendingCOQuery = { project: { managerId: userId }, status: OrderStatus.PENDING_APPROVAL };
    } else if (isExec) {
      pendingCOQuery = { status: OrderStatus.PENDING_APPROVAL };
    }

    if (pendingCOQuery) {
      const pendingCOs = await prisma.changeOrder.findMany({
        where: pendingCOQuery,
        select: {
          id: true,
          title: true,
          estimatedCost: true,
          projectId: true,
          project: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 15,
      });

      pendingCOs.forEach((co) => {
        alerts.push({
          id: `co-pending-${co.id}`,
          type: "APPROVAL_REQUIRED",
          title: "Change Order Approval Needed",
          message: `Change Order "${co.title}" for project "${co.project.name}" requires review ($${co.estimatedCost}).`,
          date: new Date().toISOString(),
          link: `/dashboard/projects/${co.projectId}`,
          isPersisted: false,
        });
      });
    }

    // 4. Urgent tasks due within 3 days (strictly role-scoped)
    const threeDaysFromNow = new Date();
    threeDaysFromNow.setDate(threeDaysFromNow.getDate() + 3);

    let pendingTasksQuery: Record<string, unknown>;
    if (isFieldEngineer) {
      pendingTasksQuery = {
        OR: [{ assigneeId: userId }, { creatorId: userId }],
        status: { not: OrderStatus.COMPLETED },
        dueDate: { lte: threeDaysFromNow },
      };
    } else if (role === Role.PROJECT_MANAGER) {
      pendingTasksQuery = {
        project: { managerId: userId },
        status: { not: OrderStatus.COMPLETED },
        dueDate: { lte: threeDaysFromNow },
      };
    } else {
      pendingTasksQuery = {
        status: { not: OrderStatus.COMPLETED },
        dueDate: { lte: threeDaysFromNow },
      };
    }

    const urgentTasks = await prisma.task.findMany({
      where: pendingTasksQuery,
      select: { id: true, title: true, dueDate: true, projectId: true },
      orderBy: { dueDate: "asc" },
      take: 15,
    });

    urgentTasks.forEach((task) => {
      alerts.push({
        id: `task-urgent-${task.id}`,
        type: "URGENT_TASK",
        title: "Upcoming Deadline",
        message: `Task "${task.title}" is due soon (${new Date(task.dueDate).toLocaleDateString()}).`,
        date: new Date().toISOString(),
        link: `/dashboard/projects/${task.projectId}`,
        isPersisted: false,
      });
    });

    return NextResponse.json({
      alerts,
      unreadWorkflowCount: dbNotifications.length,
    });
  } catch (error: any) {
    console.error("GET /api/notifications error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PATCH /api/notifications - Mark a persisted notification as read (or all)
export async function PATCH(req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { userId } = auth.session;
    const body = await req.json().catch(() => ({}));
    const { id } = body;

    if (id) {
      await prisma.notification.updateMany({
        where: { id, userId },
        data: { isRead: true },
      });
    } else {
      await prisma.notification.updateMany({
        where: { userId, isRead: false },
        data: { isRead: true },
      });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("PATCH /api/notifications error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
