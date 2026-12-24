"use client";

interface FinancialSummaryProps {
  reports: Array<{
    reportDate: string;
    dailyCost: number | null;
    dailyProfit: number | null;
    isApproved?: boolean;
    project: { id: string; name: string; code: string };
  }>;
  role: string;
}

export default function FinancialDashboard({ reports }: FinancialSummaryProps) {
  const reportsWithFinance = reports.filter((r) => r.dailyCost !== null || r.dailyProfit !== null);
  const approvedCount = reportsWithFinance.filter((r) => r.isApproved).length;

  // Live calculation from real-time daily expenses (cost) and daily work done / earnings (revenue)
  const totalCost = reportsWithFinance.reduce((s, r) => s + (r.dailyCost || 0), 0);
  const totalRevenue = reportsWithFinance.reduce((s, r) => s + (r.dailyProfit || 0), 0);
  const profitBalance = totalRevenue - totalCost;
  const isProfitable = profitBalance >= 0;
  const margin = totalRevenue > 0 ? ((profitBalance / totalRevenue) * 100).toFixed(1) : "0.0";

  // Group by project
  const byProject: Record<string, { name: string; code: string; cost: number; revenue: number; days: number; approvedDays: number }> = {};
  for (const r of reportsWithFinance) {
    if (!byProject[r.project.id]) {
      byProject[r.project.id] = { name: r.project.name, code: r.project.code, cost: 0, revenue: 0, days: 0, approvedDays: 0 };
    }
    byProject[r.project.id].cost += r.dailyCost || 0;
    byProject[r.project.id].revenue += r.dailyProfit || 0;
    byProject[r.project.id].days += 1;
    if (r.isApproved) byProject[r.project.id].approvedDays += 1;
  }

  const fmt = (v: number) =>
    v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

  if (reportsWithFinance.length === 0) {
    return (
      <div className="glass-panel" style={{ padding: "40px", textAlign: "center" }}>
        <div style={{ fontSize: "36px", marginBottom: "12px" }}>💰</div>
        <h4 style={{ fontWeight: 700, fontSize: "16px" }}>No Financial Data Yet</h4>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "6px" }}>
          Site / Office Engineers must encode daily expenses &amp; daily work done in their daily report submissions for live Cost Balance and Profit Balance metrics to populate.
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      {/* Financial Status Flag Banner */}
      <div
        className="glass-panel"
        style={{
          padding: "14px 20px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderLeft: `4px solid ${isProfitable ? "var(--success)" : "var(--error)"}`,
          backgroundColor: isProfitable ? "rgba(34,197,94,0.06)" : "rgba(239,68,68,0.06)",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div>
          <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
            Overall Project Health Flag
          </span>
          <div style={{ fontSize: "16px", fontWeight: 800, color: isProfitable ? "var(--success)" : "var(--error)", marginTop: "2px" }}>
            {isProfitable ? "🟢 PROFIT" : "🔴 LOSS"} — Net Balance {fmt(profitBalance)} ({margin}% margin)
          </div>
        </div>
        <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
          {approvedCount} / {reportsWithFinance.length} daily logs PM-approved
        </span>
      </div>

      {/* KPI Row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
        {[
          { label: "Cost Balance (Daily Expenses)", value: fmt(totalCost), color: "var(--error)", icon: "📉", sub: `${reportsWithFinance.length} days logged` },
          { label: "Daily Work Done / Earnings", value: fmt(totalRevenue), color: "var(--success)", icon: "📈", sub: "Gross baseline value" },
          { label: "Profit Balance (Net P&L)", value: fmt(profitBalance), color: isProfitable ? "var(--success)" : "var(--error)", icon: isProfitable ? "✅" : "🔴", sub: `${isProfitable ? "PROFIT" : "LOSS"} · ${margin}% margin` },
        ].map((kpi) => (
          <div key={kpi.label} className="glass-panel" style={{ padding: "20px", position: "relative", overflow: "hidden" }}>
            <div style={{ fontSize: "28px", marginBottom: "8px" }}>{kpi.icon}</div>
            <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>{kpi.label}</div>
            <div style={{ fontSize: "22px", fontWeight: 800, color: kpi.color, marginTop: "4px" }}>{kpi.value}</div>
            <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Project Breakdown */}
      <section className="glass-panel" style={{ padding: "24px" }}>
        <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "16px" }}>📊 Financial Breakdown by Project</h4>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {Object.entries(byProject).map(([id, proj]) => {
            const projPL = proj.revenue - proj.cost;
            const projProfit = projPL >= 0;
            const projMargin = proj.revenue > 0 ? ((projPL / proj.revenue) * 100).toFixed(1) : "0.0";
            return (
              <div key={id} style={{ padding: "16px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--bg-base)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "12px", gap: "8px", flexWrap: "wrap" }}>
                  <div>
                    <span style={{ fontSize: "11px", color: "var(--accent)", fontWeight: 700, textTransform: "uppercase" }}>{proj.code}</span>
                    <div style={{ fontWeight: 700, fontSize: "14px", marginTop: "2px" }}>{proj.name}</div>
                    <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>
                      {proj.days} day(s) logged ({proj.approvedDays} PM-approved)
                    </div>
                  </div>
                  <span style={{
                    padding: "4px 12px",
                    borderRadius: "var(--radius-full)",
                    fontSize: "12px",
                    fontWeight: 700,
                    backgroundColor: projProfit ? "rgba(34,197,94,0.15)" : "rgba(239,68,68,0.15)",
                    color: projProfit ? "var(--success)" : "var(--error)",
                  }}>
                    {projProfit ? "✅ PROFIT" : "🔴 LOSS"} · {projMargin}%
                  </span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px" }}>
                  <div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Cost Balance</div>
                    <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--error)" }}>{fmt(proj.cost)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Work Done / Earnings</div>
                    <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--success)" }}>{fmt(proj.revenue)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Profit Balance</div>
                    <div style={{ fontSize: "16px", fontWeight: 700, color: projProfit ? "var(--success)" : "var(--error)" }}>{fmt(projPL)}</div>
                  </div>
                </div>
                {proj.revenue > 0 && (
                  <div style={{ marginTop: "10px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "10px", color: "var(--text-muted)", marginBottom: "4px" }}>
                      <span>Cost coverage ratio</span>
                      <span>{Math.min(100, Math.round((proj.cost / proj.revenue) * 100))}%</span>
                    </div>
                    <div style={{ height: "4px", backgroundColor: "var(--border)", borderRadius: "var(--radius-full)", overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${Math.min(100, (proj.cost / proj.revenue) * 100)}%`, backgroundColor: proj.cost > proj.revenue ? "var(--error)" : "var(--success)", transition: "width 0.4s ease" }} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Per-Day Log */}
      <section className="glass-panel" style={{ padding: "24px" }}>
        <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "16px" }}>📅 Daily Financial Log</h4>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
            <thead>
              <tr style={{ borderBottom: "2px solid var(--border)" }}>
                {["Date", "Project", "Cost Balance", "Work Done", "Profit Balance", "Status", "Approval"].map((h) => (
                  <th key={h} style={{ padding: "8px 12px", textAlign: "left", fontWeight: 700, color: "var(--text-secondary)", backgroundColor: "var(--bg-base)" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reportsWithFinance.map((r, i) => {
                const pl = (r.dailyProfit || 0) - (r.dailyCost || 0);
                const dayProfit = pl >= 0;
                return (
                  <tr key={i} style={{ borderBottom: "1px solid var(--border)", backgroundColor: i % 2 === 0 ? "transparent" : "rgba(255,255,255,0.02)" }}>
                    <td style={{ padding: "10px 12px", fontWeight: 600 }}>{new Date(r.reportDate).toLocaleDateString()}</td>
                    <td style={{ padding: "10px 12px", color: "var(--text-secondary)" }}>{r.project.code} – {r.project.name}</td>
                    <td style={{ padding: "10px 12px", color: "var(--error)", fontWeight: 600 }}>{fmt(r.dailyCost || 0)}</td>
                    <td style={{ padding: "10px 12px", color: "var(--success)", fontWeight: 600 }}>{fmt(r.dailyProfit || 0)}</td>
                    <td style={{ padding: "10px 12px", color: dayProfit ? "var(--success)" : "var(--error)", fontWeight: 700 }}>{fmt(pl)}</td>
                    <td style={{ padding: "10px 12px" }}>
                      <span style={{ fontSize: "10px", fontWeight: 700, padding: "2px 8px", borderRadius: "var(--radius-full)", backgroundColor: dayProfit ? "rgba(34,197,94,0.15)" : "rgba(239,68,68,0.15)", color: dayProfit ? "var(--success)" : "var(--error)" }}>
                        {dayProfit ? "PROFIT" : "LOSS"}
                      </span>
                    </td>
                    <td style={{ padding: "10px 12px", fontSize: "11px", color: r.isApproved ? "var(--success)" : "var(--warning)" }}>
                      {r.isApproved ? "Approved" : "Pending PM"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
