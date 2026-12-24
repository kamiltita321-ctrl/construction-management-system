import { prisma } from "@/lib/db";
import { OrderStatus, ProjectStatus, Role } from "@prisma/client";

/**
 * Automatically promote a project from PLANNING to ACTIVE
 * when real execution begins (first WO submitted to SE, first Daily Report, or first Voucher released).
 * Never overrides ON_HOLD, COMPLETED, or CANCELLED projects.
 */
export async function activateProjectIfPlanning(projectId: string, reason: string) {
  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, status: true, managerId: true },
    });
    if (!project || project.status !== ProjectStatus.PLANNING) return false;

    const updated = await prisma.project.updateMany({
      where: { id: projectId, status: ProjectStatus.PLANNING },
      data: { status: ProjectStatus.ACTIVE },
    });

    if (updated.count > 0) {
      await prisma.notification.create({
        data: {
          userId: project.managerId,
          title: `Project Status: ${project.name} is now ACTIVE`,
          message: `Automatically moved from PLANNING to ACTIVE (${reason}).`,
          link: `/dashboard/projects/${projectId}`,
        },
      });
      return true;
    }
    return false;
  } catch (err) {
    console.error("activateProjectIfPlanning error:", err);
    return false;
  }
}

/**
 * Automatically mark an ACTIVE project as COMPLETED when closeout gates are satisfied:
 * - At least 1 milestone exists, and ALL milestones are completed
 * - All non-rejected Work Orders are COMPLETED
 * - No open (non-rejected, non-completed) Change Orders
 * - No open (non-completed) Inspections
 * - No pending Withdrawal Vouchers (PENDING_CE / PENDING_PM)
 *
 * Never overrides PLANNING, ON_HOLD, or CANCELLED projects.
 */
export async function checkAndCompleteProject(projectId: string) {
  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, status: true, managerId: true },
    });
    if (!project || project.status !== ProjectStatus.ACTIVE) return false;

    const [
      totalMilestones,
      openMilestones,
      openTasks,
      openChangeOrders,
      openInspections,
      openVouchers,
    ] = await Promise.all([
      prisma.milestone.count({ where: { projectId } }),
      prisma.milestone.count({ where: { projectId, isCompleted: false } }),
      prisma.task.count({
        where: {
          projectId,
          status: { not: OrderStatus.REJECTED },
          workflowStage: { not: "COMPLETED" },
        },
      }),
      prisma.changeOrder.count({
        where: {
          projectId,
          status: { not: OrderStatus.REJECTED },
          workflowStage: { not: "COMPLETED" },
        },
      }),
      prisma.inspectionRecord.count({
        where: {
          projectId,
          workflowStage: { not: "COMPLETED" },
        },
      }),
      prisma.withdrawalVoucher.count({
        where: {
          projectId,
          status: { in: ["PENDING_CE", "PENDING_PM"] },
        },
      }),
    ]);

    if (
      totalMilestones === 0 ||
      openMilestones > 0 ||
      openTasks > 0 ||
      openChangeOrders > 0 ||
      openInspections > 0 ||
      openVouchers > 0
    ) {
      return false;
    }

    const updated = await prisma.project.updateMany({
      where: { id: projectId, status: ProjectStatus.ACTIVE },
      data: { status: ProjectStatus.COMPLETED },
    });

    if (updated.count > 0) {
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

      const recipientIds = new Set<string>([project.managerId, ...execUsers.map((u) => u.id)]);
      await prisma.notification.createMany({
        data: Array.from(recipientIds).map((userId) => ({
          userId,
          title: `Project Completed: ${project.name}`,
          message: "All milestones, work orders, change orders, inspections, and vouchers are closed. Project automatically marked COMPLETED.",
          link: `/dashboard/projects/${projectId}`,
        })),
      });
      return true;
    }
    return false;
  } catch (err) {
    console.error("checkAndCompleteProject error:", err);
    return false;
  }
}
