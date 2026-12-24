import { NextResponse } from "next/server";
import { OrderStatus, ProjectStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  verifyApiAuth,
  isExecutiveOversightRole,
  getRolePermissions,
} from "@/lib/auth-server";

/**
 * GET /api/dashboard/overview
 * Company-wide executive overview API.
 * Strictly restricted to GENERAL_MANAGER, DEPUTY_GENERAL_MANAGER, VP_OF_CONSTRUCTION.
 * All other roles receive 403 Forbidden.
 */
export async function GET() {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role } = auth.session;
    if (!isExecutiveOversightRole(role)) {
      return NextResponse.json(
        { error: "Forbidden: Company-wide overview is restricted to executive roles." },
        { status: 403 }
      );
    }

    const [projects, pendingTasksCount, pendingChangeOrdersCount, allMaterials, openInspections] =
      await Promise.all([
        prisma.project.findMany({
          include: {
            manager: { select: { firstName: true, lastName: true } },
            tasks: { select: { progress: true, status: true, workflowStage: true } },
            changeOrders: { select: { status: true, estimatedCost: true } },
          },
          orderBy: { updatedAt: "desc" },
        }),
        prisma.task.count({ where: { status: { not: OrderStatus.COMPLETED } } }),
        prisma.changeOrder.count({ where: { status: OrderStatus.PENDING_APPROVAL } }),
        prisma.material.findMany({ select: { stockCount: true, minStock: true } }),
        prisma.inspectionRecord.count({ where: { workflowStage: { not: "COMPLETED" } } }),
      ]);

    const activeProjects = projects.filter((p) => p.status === ProjectStatus.ACTIVE).length;
    const totalBudget = projects.reduce((sum, p) => sum + p.budget, 0);
    const lowStockMaterialsCount = allMaterials.filter((m) => m.stockCount <= m.minStock).length;

    let totalTasks = 0;
    let progressSum = 0;

    const projectSummaries = projects.map((p) => {
      const avgProgress =
        p.tasks.length > 0
          ? Math.round(p.tasks.reduce((s, t) => s + t.progress, 0) / p.tasks.length)
          : 0;
      totalTasks += p.tasks.length;
      progressSum += p.tasks.reduce((s, t) => s + t.progress, 0);

      const pendingWOs = p.tasks.filter((t) => t.status !== OrderStatus.COMPLETED).length;
      const pendingCOs = p.changeOrders.filter((co) => co.status === OrderStatus.PENDING_APPROVAL).length;

      return {
        id: p.id,
        code: p.code,
        name: p.name,
        location: p.location,
        status: p.status,
        category: p.category,
        budget: p.budget,
        revisedBudget: p.revisedBudget,
        avgProgress,
        pendingWOs,
        pendingCOs,
        managerName: `${p.manager.firstName} ${p.manager.lastName}`,
        dashboardUrl: `/projects/${p.id}/dashboard`,
      };
    });

    const permissions = getRolePermissions(role);

    return NextResponse.json({
      stats: {
        totalProjects: projects.length,
        activeProjects,
        pendingTasks: pendingTasksCount,
        pendingChangeOrders: pendingChangeOrdersCount,
        openInspections,
        lowStockMaterialsCount,
        totalBudget,
        avgProgress: totalTasks > 0 ? Math.round(progressSum / totalTasks) : 0,
      },
      projects: projectSummaries,
      permissions: {
        canApprove: permissions.canApprove,
        canEdit: permissions.canEdit,
      },
    });
  } catch (error) {
    console.error("GET /api/dashboard/overview error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
