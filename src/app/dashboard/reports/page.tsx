import { requireAuth, buildProjectScopeWhere, buildChildProjectScopeWhere } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { Role } from "@prisma/client";
import ReportsDashboard from "./ReportsDashboard";
import SummaryDashboard from "./SummaryDashboard";
import ReportsTabsLayout from "./ReportsTabsLayout";
import FinancialDashboard from "./FinancialDashboard";

export default async function ReportsPage() {
  const session = await requireAuth();
  const { role, userId } = session;

  // 1. Fetch daily reports strictly scoped to assigned projects (GM/DGM/VP see all)
  const childScope = buildChildProjectScopeWhere(userId, role);
  const reports = await prisma.dailyReport.findMany({
    where: childScope,
    include: {
      project: { select: { id: true, name: true, code: true } },
      submitter: { select: { firstName: true, lastName: true } },
      materialUsage: true,
      photos: true,
    },
    orderBy: { reportDate: "desc" },
  });

  // 2. Fetch projects details (with allocated materials) strictly scoped to assigned projects
  const projects = await prisma.project.findMany({
    where: buildProjectScopeWhere(userId, role),
    select: {
      id: true,
      name: true,
      code: true,
      materials: {
        include: {
          material: { select: { id: true, name: true, unit: true } },
        },
      },
    },
  });

  // 3. Fetch summary reports strictly scoped
  let summaries: any[] = [];
  if (role !== Role.OFFICE_ENGINEER) {
    summaries = await prisma.summaryReport.findMany({
      where: childScope,
      include: {
        project: { select: { id: true, name: true, code: true } },
        compiler: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  // Serialize objects for client hydration
  const serializedReports = reports.map((r) => ({
    id: r.id,
    reportDate: r.reportDate.toISOString().split("T")[0],
    workCompleted: r.workCompleted,
    issuesFaced: r.issuesFaced,
    weather: r.weather,
    isApproved: r.isApproved,
    approvedBy: r.approvedBy,
    dailyCost: (r as any).dailyCost ?? null,
    dailyProfit: (r as any).dailyProfit ?? null,
    project: r.project,
    submitterId: r.submitterId,
    submitter: r.submitter,
    lastEditedBy: r.lastEditedBy,
    lastEditedRole: r.lastEditedRole,
    lastEditedAt: r.lastEditedAt ? r.lastEditedAt.toISOString() : null,
    materialUsage: r.materialUsage.map((u) => ({
      id: u.id,
      materialName: u.materialName,
      quantityUsed: u.quantityUsed
    })),
    photos: r.photos.map((p) => ({
      id: p.id,
      fileUrl: p.fileUrl,
      caption: p.caption
    }))
  }));

  const serializedProjects = projects.map((p) => ({
    id: p.id,
    name: p.name,
    code: p.code,
    materials: p.materials.map((m) => ({
      material: {
        id: m.material.id,
        name: m.material.name,
        unit: m.material.unit
      }
    }))
  }));

  const serializedSummaries = summaries.map((s) => ({
    id: s.id,
    title: s.title,
    reportType: s.reportType,
    startDate: s.startDate.toISOString().split("T")[0],
    endDate: s.endDate.toISOString().split("T")[0],
    commentary: s.commentary,
    project: s.project,
    compiler: s.compiler
  }));

  const reportsDashboard = (
    <ReportsDashboard
      initialReports={serializedReports}
      projects={serializedProjects}
      currentUser={{
        id: userId,
        role,
        firstName: session.firstName,
        lastName: session.lastName
      }}
    />
  );

  const summaryDashboard = (
    <SummaryDashboard
      initialSummaries={serializedSummaries}
      projects={serializedProjects}
      currentUser={{ role }}
    />
  );

  const financialDashboard = role !== Role.OFFICE_ENGINEER ? (
    <FinancialDashboard
      reports={serializedReports.map((r) => ({ reportDate: r.reportDate, dailyCost: r.dailyCost, dailyProfit: r.dailyProfit, project: r.project }))}
      role={role}
    />
  ) : null;

  return (
    <ReportsTabsLayout
      reportsDashboard={reportsDashboard}
      summaryDashboard={summaryDashboard}
      financialDashboard={financialDashboard}
      isSiteEngineer={role === Role.OFFICE_ENGINEER}
    />
  );
}
