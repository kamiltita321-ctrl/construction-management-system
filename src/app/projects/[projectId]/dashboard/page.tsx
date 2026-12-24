import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  requireAuth,
  canUserAccessProject,
  isExecutiveOversightRole,
  getRolePermissions,
} from "@/lib/auth-server";
import LogoutButton from "@/app/dashboard/LogoutButton";

export default async function ProjectSubDashboardPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const session = await requireAuth();
  const { userId, role, firstName, lastName } = session;
  const { projectId } = await params;

  // Enforce strict per-project isolation (unless GM, DGM, VP)
  const hasAccess = await canUserAccessProject(userId, role, projectId);
  if (!hasAccess) {
    redirect("/forbidden");
  }

  const isExecutive = isExecutiveOversightRole(role);
  const perms = getRolePermissions(role);

  // Query ONLY data strictly scoped to `projectId`
  const [project, tasks, changeOrders, reports, inspections, documents, visitors] =
    await Promise.all([
      prisma.project.findUnique({
        where: { id: projectId },
        include: {
          manager: { select: { id: true, firstName: true, lastName: true } },
          engineers: { select: { id: true, firstName: true, lastName: true, role: true } },
          milestones: { orderBy: { dueDate: "asc" } },
        },
      }),
      prisma.task.findMany({
        where: { projectId },
        select: {
          id: true,
          title: true,
          status: true,
          workflowStage: true,
          progress: true,
          dueDate: true,
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.changeOrder.findMany({
        where: { projectId },
        select: {
          id: true,
          title: true,
          estimatedCost: true,
          status: true,
          workflowStage: true,
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.dailyReport.findMany({
        where: { projectId },
        select: {
          id: true,
          reportDate: true,
          dailyCost: true,
          dailyProfit: true,
          issuesFaced: true,
          lagReason: true,
          isApproved: true,
        },
        orderBy: { reportDate: "desc" },
        take: 20,
      }),
      prisma.inspectionRecord.findMany({
        where: { projectId },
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
          projectId,
          confidentialityLevel: { gte: perms.maxConfidentialityLevel },
        },
        select: {
          id: true,
          title: true,
          referenceNumber: true,
          confidentialityLevel: true,
          documentDate: true,
        },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
      perms.canViewVisitors
        ? prisma.visitorLog.findMany({
            where: { projectId },
            select: {
              id: true,
              visitorName: true,
              organization: true,
              purpose: true,
              visitDatetime: true,
            },
            orderBy: { visitDatetime: "desc" },
            take: 5,
          })
        : Promise.resolve(null),
    ]);

  if (!project) {
    notFound();
  }

  const avgProgress =
    tasks.length > 0
      ? Math.round(tasks.reduce((sum, t) => sum + t.progress, 0) / tasks.length)
      : 0;
  const openTasks = tasks.filter((t) => t.status !== OrderStatus.COMPLETED);
  const pendingCOs = changeOrders.filter((c) => c.status === OrderStatus.PENDING_APPROVAL);
  const approvedCOCost = changeOrders
    .filter((c) => c.status === OrderStatus.APPROVED)
    .reduce((s, c) => s + c.estimatedCost, 0);
  const revisedBudget = project.revisedBudget ?? project.budget + approvedCOCost;
  const openInspections = inspections.filter((i) => i.workflowStage !== "COMPLETED");

  const financeReports = reports.filter((r) => r.dailyCost !== null || r.dailyProfit !== null);
  const totalCost = financeReports.reduce((s, r) => s + (r.dailyCost ?? 0), 0);
  const totalEarnings = financeReports.reduce((s, r) => s + (r.dailyProfit ?? 0), 0);
  const profitBalance = totalEarnings - totalCost;
  const recentIssues = reports.filter((r) => Boolean(r.issuesFaced || r.lagReason)).slice(0, 6);

  const fmt = (v: number) =>
    v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg-base)", padding: "28px 24px" }}>
      <div style={{ maxWidth: "1200px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "24px" }}>
        {/* Header */}
        <header
          className="glass-panel"
          style={{
            padding: "20px 24px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "14px",
          }}
        >
          <div>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", marginBottom: "6px", flexWrap: "wrap" }}>
              <Link
                href={isExecutive ? "/dashboard" : "/my-projects"}
                style={{ fontSize: "12px", color: "var(--accent)", fontWeight: 600 }}
              >
                ← {isExecutive ? "Company Dashboard" : "My Assigned Projects"}
              </Link>
              <span style={{ color: "var(--text-muted)" }}>/</span>
              <span style={{ fontSize: "12px", color: "var(--text-secondary)", fontWeight: 700 }}>
                {project.code}
              </span>
            </div>
            <h1 style={{ fontSize: "26px", fontWeight: 800, margin: 0 }}>{project.name}</h1>
            <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
              📍 {project.location}
              {project.clientName ? ` · Client: ${project.clientName}` : ""} ·{" "}
              {project.status.replace(/_/g, " ")} · {project.category}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
              {firstName} {lastName} ({role.replace(/_/g, " ")})
            </span>
            <Link
              href={`/dashboard/projects/${project.id}`}
              className="btn btn-primary"
              style={{ backgroundColor: "var(--accent)", border: "none", fontSize: "13px" }}
            >
              Open Full Workspace →
            </Link>
            <LogoutButton />
          </div>
        </header>

        {/* Project-only KPI Strip */}
        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "14px" }}>
          {[
            { label: "Physical Progress", value: `${avgProgress}%`, sub: `${tasks.length} work orders`, color: "var(--accent)" },
            { label: "Open Work Orders", value: openTasks.length, sub: `${tasks.length - openTasks.length} completed`, color: "#f59e0b" },
            { label: "Pending Change Orders", value: pendingCOs.length, sub: `Revised: ${fmt(revisedBudget)}`, color: "#a855f7" },
            { label: "Open Inspections", value: openInspections.length, sub: `${inspections.length} total`, color: "#06b6d4" },
            { label: "Profit Balance", value: fmt(profitBalance), sub: financeReports.length > 0 ? (profitBalance >= 0 ? "PROFIT" : "LOSS") : "No logs yet", color: profitBalance >= 0 ? "var(--success)" : "var(--error)" },
          ].map((kpi) => (
            <div key={kpi.label} className="glass-panel" style={{ padding: "18px", borderTop: `3px solid ${kpi.color}` }}>
              <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
                {kpi.label}
              </div>
              <div style={{ fontSize: "24px", fontWeight: 800, color: kpi.color, marginTop: "4px" }}>
                {kpi.value}
              </div>
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "2px" }}>
                {kpi.sub}
              </div>
            </div>
          ))}
        </section>

        {/* Main scoped grids */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "20px" }}>
          {/* Active Work Orders */}
          <section className="glass-panel" style={{ padding: "20px" }}>
            <h2 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "12px" }}>
              Project Work Orders ({openTasks.length} open)
            </h2>
            {tasks.length === 0 ? (
              <p style={{ fontSize: "13px", color: "var(--text-muted)", margin: 0 }}>No work orders in this project yet.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {tasks.slice(0, 6).map((t) => (
                  <div
                    key={t.id}
                    style={{
                      padding: "10px 12px",
                      borderRadius: "var(--radius-sm)",
                      background: "var(--bg-base)",
                      border: "1px solid var(--border)",
                      display: "flex",
                      justifyContent: "space-between",
                      gap: "10px",
                      fontSize: "13px",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600 }}>{t.title}</div>
                      <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                        {t.workflowStage.replace(/_/g, " ")} · {t.status.replace(/_/g, " ")}
                      </div>
                    </div>
                    <span style={{ fontWeight: 700, color: "var(--accent)", whiteSpace: "nowrap" }}>
                      {t.progress}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Issues & Lag Log */}
          <section className="glass-panel" style={{ padding: "20px" }}>
            <h2 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "12px" }}>
              Project Issues &amp; Lag Log
            </h2>
            {recentIssues.length === 0 && !project.lagReason ? (
              <p style={{ fontSize: "13px", color: "var(--text-muted)", margin: 0 }}>No issues or lag notes recorded for this project.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {project.lagReason && (
                  <div style={{ padding: "10px 12px", borderRadius: "var(--radius-sm)", background: "rgba(245,158,11,0.08)", border: "1px solid var(--warning)", fontSize: "12px" }}>
                    <strong>Executive Lag Note:</strong> {project.lagReason}
                  </div>
                )}
                {recentIssues.map((r) => (
                  <div
                    key={r.id}
                    style={{
                      padding: "10px 12px",
                      borderRadius: "var(--radius-sm)",
                      background: "var(--bg-base)",
                      border: "1px solid var(--border)",
                      fontSize: "12px",
                    }}
                  >
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", marginBottom: "3px" }}>
                      {r.reportDate.toISOString().split("T")[0]}
                    </div>
                    {r.issuesFaced && <div><strong>Issue:</strong> {r.issuesFaced}</div>}
                    {r.lagReason && <div><strong>Lag:</strong> {r.lagReason}</div>}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Documents (filtered by role confidentiality) */}
          <section className="glass-panel" style={{ padding: "20px" }}>
            <h2 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "12px" }}>
              Accessible Documents ({documents.length})
            </h2>
            {documents.length === 0 ? (
              <p style={{ fontSize: "13px", color: "var(--text-muted)", margin: 0 }}>No documents visible for your role.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {documents.map((doc) => (
                  <div
                    key={doc.id}
                    style={{
                      padding: "8px 12px",
                      borderRadius: "var(--radius-sm)",
                      background: "var(--bg-base)",
                      border: "1px solid var(--border)",
                      fontSize: "12px",
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <span>{doc.title}{doc.referenceNumber ? ` (${doc.referenceNumber})` : ""}</span>
                    <span style={{ fontSize: "10px", color: "var(--text-muted)", fontWeight: 700 }}>
                      L{doc.confidentialityLevel}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Visitors (Executive-only) */}
          {perms.canViewVisitors && visitors && (
            <section className="glass-panel" style={{ padding: "20px" }}>
              <h2 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "12px" }}>
                Site Visitors (Executive View)
              </h2>
              {visitors.length === 0 ? (
                <p style={{ fontSize: "13px", color: "var(--text-muted)", margin: 0 }}>No visitors logged.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {visitors.map((v) => (
                    <div
                      key={v.id}
                      style={{
                        padding: "8px 12px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--bg-base)",
                        border: "1px solid var(--border)",
                        fontSize: "12px",
                      }}
                    >
                      <strong>{v.visitorName}</strong>
                      {v.organization ? ` · ${v.organization}` : ""} — {v.purpose.replace(/_/g, " ")}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
