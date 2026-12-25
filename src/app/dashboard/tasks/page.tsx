import { requireAuth, buildProjectScopeWhere, buildChildProjectScopeWhere } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { Role } from "@prisma/client";

export const dynamic = "force-dynamic";
import TasksDashboard from "./TasksDashboard";

export default async function TasksPage() {
  const session = await requireAuth();
  const { role, userId } = session;

  // Strict project isolation: GM/DGM/VP see all; everyone else sees ONLY assigned projects
  const childScope = buildChildProjectScopeWhere(userId, role);

  // 1. Fetch Work Orders (Tasks) matching project isolation
  const tasks = await prisma.task.findMany({
    where: childScope,
    include: {
      project: { select: { name: true, code: true } },
      assignee: { select: { firstName: true, lastName: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  // 2. Fetch Change Orders matching project isolation
  const changeOrders = await prisma.changeOrder.findMany({
    where: childScope,
    include: {
      project: { select: { name: true, code: true, budget: true } },
      requester: { select: { firstName: true, lastName: true } },
      approver: { select: { firstName: true, lastName: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  // 3. Fetch active projects list strictly scoped to assigned projects
  const projects = await prisma.project.findMany({
    where: buildProjectScopeWhere(userId, role),
    select: { id: true, name: true, code: true },
  });

  // 4. Fetch Site Engineers list for Work Order assignment
  const engineers = await prisma.user.findMany({
    where: { role: Role.SITE_ENGINEER, isActive: true },
    select: { id: true, firstName: true, lastName: true, role: true },
  });

  // Serialize models to plain items
  const serializedTasks = tasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    dueDate: t.dueDate.toISOString().split("T")[0],
    status: t.status,
    workflowStage: t.workflowStage,
    type: t.type,
    progress: t.progress,
    projectId: t.projectId,
    project: t.project,
    assigneeId: t.assigneeId,
    assignee: t.assignee,
  }));

  const serializedCOs = changeOrders.map((co) => ({
    id: co.id,
    title: co.title,
    description: co.description,
    estimatedCost: co.estimatedCost,
    status: co.status,
    workflowStage: co.workflowStage,
    requestLetterUrl: co.requestLetterUrl,
    rejectionReason: co.rejectionReason,
    projectId: co.projectId,
    project: co.project,
    requester: co.requester,
    approver: co.approver,
  }));

  return (
    <TasksDashboard
      initialTasks={serializedTasks}
      initialChangeOrders={serializedCOs}
      projects={projects}
      engineers={engineers}
      currentUser={{
        id: session.userId,
        email: session.email,
        role: session.role,
        firstName: session.firstName,
        lastName: session.lastName,
      }}
    />
  );
}
