import { NextRequest, NextResponse } from "next/server";
import { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  verifyApiAuth,
  requireProjectAccess,
  getRolePermissions,
} from "@/lib/auth-server";

/**
 * GET /api/projects/[id]/dashboard
 * Returns ONLY data scoped to the requested projectId, filtered by both
 * the user's project assignment (403 if unassigned) and centralized role privileges.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { userId, role } = auth.session;

    const access = await requireProjectAccess(userId, role, id);
    if (!access.allowed) return access.response;

    const perms = getRolePermissions(role);

    const [project, tasks, changeOrders, reports, inspections, documents, visitors] =
      await Promise.all([
        prisma.project.findUnique({
          where: { id },
          include: {
            manager: {
              select: { id: true, firstName: true, lastName: true, role: true },
            },
            engineers: {
              select: { id: true, firstName: true, lastName: true, role: true },
            },
            milestones: {
              orderBy: { dueDate: "asc" },
            },
          },
        }),
        prisma.task.findMany({
          where: { projectId: id },
          select: {
            id: true,
            title: true,
            status: true,
            workflowStage: true,
            progress: true,
            dueDate: true,
            updatedAt: true,
          },
          orderBy: { updatedAt: "desc" },
        }),
        prisma.changeOrder.findMany({
          where: { projectId: id },
          select: {
            id: true,
            title: true,
            estimatedCost: true,
            status: true,
            workflowStage: true,
            updatedAt: true,
          },
          orderBy: { updatedAt: "desc" },
        }),
        prisma.dailyReport.findMany({
          where: { projectId: id },
          select: {
            id: true,
            reportDate: true,
            dailyCost: true,
            dailyProfit: true,
            isApproved: true,
            lagReason: true,
            issuesFaced: true,
          },
          orderBy: { reportDate: "desc" },
          take: 30,
        }),
        prisma.inspectionRecord.findMany({
          where: { projectId: id },
          select: {
            id: true,
            inspectionType: true,
            area: true,
            outcome: true,
            workflowStage: true,
            inspectionDate: true,
          },
          orderBy: { inspectionDate: "desc" },
        }),
        prisma.document.findMany({
          where: {
            projectId: id,
            confidentialityLevel: { gte: perms.maxConfidentialityLevel },
          },
          select: {
            id: true,
            title: true,
            referenceNumber: true,
            documentDate: true,
            confidentialityLevel: true,
          },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
        perms.canViewVisitors
          ? prisma.visitorLog.findMany({
              where: { projectId: id },
              select: {
                id: true,
                visitorName: true,
                organization: true,
                purpose: true,
                visitDatetime: true,
              },
              orderBy: { visitDatetime: "desc" },
              take: 10,
            })
          : Promise.resolve(null),
      ]);

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const avgProgress =
      tasks.length > 0
        ? Math.round(tasks.reduce((sum, t) => sum + t.progress, 0) / tasks.length)
        : 0;
    const pendingTasks = tasks.filter((t) => t.status !== OrderStatus.COMPLETED).length;
    const pendingCOs = changeOrders.filter(
      (co) => co.status === OrderStatus.PENDING_APPROVAL
    ).length;
    const approvedCOCost = changeOrders
      .filter((co) => co.status === OrderStatus.APPROVED)
      .reduce((sum, co) => sum + co.estimatedCost, 0);

    const financeReports = reports.filter(
      (r) => r.dailyCost !== null || r.dailyProfit !== null
    );
    const totalCost = financeReports.reduce((s, r) => s + (r.dailyCost ?? 0), 0);
    const totalEarnings = financeReports.reduce((s, r) => s + (r.dailyProfit ?? 0), 0);

    return NextResponse.json({
      project: {
        id: project.id,
        code: project.code,
        name: project.name,
        location: project.location,
        clientName: project.clientName,
        status: project.status,
        category: project.category,
        budget: project.budget,
        revisedBudget: project.revisedBudget ?? project.budget + approvedCOCost,
        startDate: project.startDate,
        endDate: project.endDate,
        lagReason: project.lagReason,
        manager: project.manager,
        teamCount: project.engineers.length + 1,
      },
      stats: {
        avgProgress,
        totalTasks: tasks.length,
        pendingTasks,
        pendingCOs,
        openInspections: inspections.filter((i) => i.workflowStage !== "COMPLETED").length,
        completedMilestones: project.milestones.filter((m) => m.isCompleted).length,
        totalMilestones: project.milestones.length,
        totalCost,
        totalEarnings,
        profitBalance: totalEarnings - totalCost,
      },
      tasks,
      changeOrders,
      inspections,
      milestones: project.milestones,
      documents,
      recentIssues: reports
        .filter((r) => Boolean(r.issuesFaced || r.lagReason))
        .slice(0, 10),
      visitors,
      permissions: {
        canApprove: perms.canApprove,
        canEdit: perms.canEdit,
        canViewVisitors: perms.canViewVisitors,
        maxConfidentialityLevel: perms.maxConfidentialityLevel,
      },
    });
  } catch (error) {
    console.error("GET /api/projects/[id]/dashboard error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
