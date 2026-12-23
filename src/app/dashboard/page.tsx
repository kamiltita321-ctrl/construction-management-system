import { requireAuth } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { Role, ProjectStatus, OrderStatus } from "@prisma/client";
import OverviewDashboard from "./OverviewDashboard";

export default async function DashboardPage() {
  const session = await requireAuth();
  const { role, userId } = session;

  const isFieldEngineer =
    role === Role.OFFICE_ENGINEER ||
    role === Role.CONSTRUCTION_ENGINEER ||
    role === Role.SITE_ENGINEER;

  // 1. Query projects scoped by role
  let projectQuery: any;
  if (role === Role.OFFICE_ENGINEER) {
    projectQuery = { engineers: { some: { id: userId } } };
  } else if (role === Role.CONSTRUCTION_ENGINEER || role === Role.SITE_ENGINEER) {
    projectQuery = {}; // Matches project workspace fallback access for CE/SE
  } else if (role === Role.PROJECT_MANAGER) {
    projectQuery = { managerId: userId };
  } else {
    projectQuery = {}; // Admin, GM, DGM, VP see all
  }

  const projects = await prisma.project.findMany({
    where: projectQuery,
    include: {
      tasks: { select: { progress: true, status: true } },
      changeOrders: { select: { status: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  // 2. Compute metrics
  const activeProjectsCount = projects.filter(p => p.status === ProjectStatus.ACTIVE).length;
  const totalBudget = projects.reduce((acc, p) => acc + p.budget, 0);

  // Per-project average task progress
  const projectsData = projects.map(p => {
    const tasks = p.tasks;
    const avgProgress = tasks.length > 0
      ? Math.round(tasks.reduce((acc, t) => acc + t.progress, 0) / tasks.length)
      : 0;
    return { name: p.name, budget: p.budget, status: p.status, progress: avgProgress };
  });

  // 3. Pending tasks count & stage counters (strictly role-scoped)
  let allScopedTaskQuery: any;
  if (isFieldEngineer) {
    allScopedTaskQuery = {
      OR: [
        { project: { engineers: { some: { id: userId } } } },
        { creatorId: userId },
        { assigneeId: userId },
      ],
    };
  } else if (role === Role.PROJECT_MANAGER) {
    allScopedTaskQuery = { project: { managerId: userId } };
  } else {
    allScopedTaskQuery = {};
  }

  const taskQuery: any = {
    ...allScopedTaskQuery,
    status: { not: OrderStatus.COMPLETED },
  };

  const pendingTasksCount = await prisma.task.count({ where: taskQuery });

  const scopedTasksForCounts = await prisma.task.findMany({
    where: allScopedTaskQuery,
    select: { workflowStage: true, status: true },
  });

  const pendingWoCounts: Record<string, number> = {
    INITIATED: 0,
    SE_EXECUTION: 0,
    CE_QC_REVIEW: 0,
    PM_APPROVAL: 0,
    CONSULTANT_REVIEW: 0,
    COMPLETED: 0,
    REJECTED: 0,
  };

  for (const t of scopedTasksForCounts) {
    if (t.status === OrderStatus.REJECTED) {
      pendingWoCounts.REJECTED += 1;
    } else if (pendingWoCounts[t.workflowStage] !== undefined) {
      pendingWoCounts[t.workflowStage] += 1;
    }
  }

  // Action-required count tailored to the signed-in user's role
  let myActionWoCount = 0;
  let myActionWoLabel = "Open Work Orders";
  if (role === Role.CONSTRUCTION_ENGINEER) {
    myActionWoCount =
      pendingWoCounts.INITIATED +
      pendingWoCounts.CE_QC_REVIEW +
      pendingWoCounts.REJECTED;
    myActionWoLabel = "Awaiting CE Action";
  } else if (role === Role.SITE_ENGINEER) {
    myActionWoCount = pendingWoCounts.SE_EXECUTION;
    myActionWoLabel = "Awaiting SE Review";
  } else if (role === Role.PROJECT_MANAGER) {
    myActionWoCount = pendingWoCounts.PM_APPROVAL;
    myActionWoLabel = "Awaiting PM Approval";
  } else if (role === Role.OFFICE_ENGINEER) {
    myActionWoCount = pendingTasksCount;
    myActionWoLabel = "My Open Tasks";
  } else {
    myActionWoCount = pendingWoCounts.CONSULTANT_REVIEW;
    myActionWoLabel = "Awaiting Consultant Review";
  }

  // 4. Pending change orders
  let coQuery: any;
  if (isFieldEngineer) {
    coQuery = { project: { engineers: { some: { id: userId } } }, status: OrderStatus.PENDING_APPROVAL };
  } else if (role === Role.PROJECT_MANAGER) {
    coQuery = { project: { managerId: userId }, status: OrderStatus.PENDING_APPROVAL };
  } else {
    coQuery = { status: OrderStatus.PENDING_APPROVAL };
  }
  const pendingChangeOrdersCount = await prisma.changeOrder.count({ where: coQuery });

  // 5. Low stock count
  const allMaterials = await prisma.material.findMany({
    select: { stockCount: true, minStock: true },
  });
  const lowStockCount = allMaterials.filter(m => m.stockCount <= m.minStock).length;

  // 6. Overall avg task progress (weighted)
  let totalTasks = 0;
  let accumulatedProgress = 0;
  projects.forEach(p => {
    p.tasks.forEach(t => {
      totalTasks++;
      accumulatedProgress += t.progress;
    });
  });
  const avgProgress = totalTasks > 0 ? Math.round(accumulatedProgress / totalTasks) : 0;

  // 7. Recent activity feed
  const recentTasks = await prisma.task.findMany({
    where: allScopedTaskQuery,
    orderBy: { updatedAt: "desc" },
    take: 5,
    select: { id: true, title: true, status: true, workflowStage: true, progress: true, updatedAt: true },
  });

  const recentCOs = await prisma.changeOrder.findMany({
    where: coQuery,
    orderBy: { updatedAt: "desc" },
    take: 5,
    select: { id: true, title: true, status: true, updatedAt: true },
  });

  const recentActivities = [
    ...recentTasks.map(t => ({
      id: `task-${t.id}`,
      description: `Work Order updated: "${t.title}" — ${t.workflowStage.replace(/_/g, " ")} (${t.status.replace(/_/g, " ")})`,
      date: t.updatedAt.toISOString(),
    })),
    ...recentCOs.map(co => ({
      id: `co-${co.id}`,
      description: `Change Order: "${co.title}" is ${co.status.replace(/_/g, " ")}`,
      date: co.updatedAt.toISOString(),
    })),
  ]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 10);

  return (
    <OverviewDashboard
      stats={{
        activeProjects: activeProjectsCount || projects.length,
        pendingTasks: pendingTasksCount,
        myActionWoCount,
        myActionWoLabel,
        pendingWoCounts,
        lowStockMaterialsCount: lowStockCount,
        pendingChangeOrdersCount,
        totalBudget,
        avgProgress,
      }}
      charts={{ projectsData, recentActivities }}
      currentUser={{ role, firstName: session.firstName }}
    />
  );
}
