import Link from "next/link";
import { redirect } from "next/navigation";
import {
  requireAuth,
  isExecutiveOversightRole,
  getAssignedProjectsForUser,
} from "@/lib/auth-server";
import LogoutButton from "@/app/dashboard/LogoutButton";

export default async function MyProjectsLandingPage() {
  const session = await requireAuth();
  const { userId, role, firstName, lastName, email } = session;

  if (isExecutiveOversightRole(role)) {
    redirect("/dashboard");
  }

  const assignedProjects = await getAssignedProjectsForUser(userId);

  if (assignedProjects.length === 1) {
    redirect(`/projects/${assignedProjects[0].id}/dashboard`);
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg-base)", padding: "32px 24px" }}>
      <div style={{ maxWidth: "1080px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "28px" }}>
        <header
          className="glass-panel"
          style={{
            padding: "18px 24px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
          }}
        >
          <div>
            <div style={{ fontSize: "12px", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              {role.replace(/_/g, " ")}
            </div>
            <h1 style={{ fontSize: "22px", fontWeight: 800, margin: "2px 0 0" }}>
              My Assigned Projects
            </h1>
            <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
              {firstName} {lastName} · {email}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            {role === "SYSTEM_ADMIN" && (
              <Link href="/dashboard/admin" className="btn btn-secondary" style={{ fontSize: "13px" }}>
                Admin Panel
              </Link>
            )}
            <LogoutButton />
          </div>
        </header>

        {assignedProjects.length === 0 ? (
          <section
            className="glass-panel"
            style={{
              padding: "64px 24px",
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "12px",
            }}
          >
            <div style={{ fontSize: "44px" }}>📁</div>
            <h2 style={{ fontSize: "20px", fontWeight: 700, margin: 0 }}>
              No projects assigned yet. Contact your administrator.
            </h2>
            <p style={{ fontSize: "14px", color: "var(--text-secondary)", maxWidth: "460px", margin: 0 }}>
              Once an executive assigns you to a project, it will appear here automatically.
            </p>
          </section>
        ) : (
          <section
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
              gap: "16px",
            }}
          >
            {assignedProjects.map((project) => (
              <Link
                key={project.id}
                href={`/projects/${project.id}/dashboard`}
                style={{ textDecoration: "none" }}
              >
                <div
                  className="glass-panel-interactive"
                  style={{
                    padding: "22px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                    height: "100%",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 800,
                        color: "var(--accent)",
                        letterSpacing: "0.4px",
                      }}
                    >
                      {project.code}
                    </span>
                    <span
                      style={{
                        fontSize: "10px",
                        fontWeight: 700,
                        padding: "2px 8px",
                        borderRadius: "var(--radius-full)",
                        background: "rgba(99,102,241,0.12)",
                        color: "var(--accent)",
                        textTransform: "uppercase",
                      }}
                    >
                      {project.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div style={{ fontSize: "17px", fontWeight: 700, color: "var(--text-primary)" }}>
                    {project.name}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                    📍 {project.location} · {project.category}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "auto", paddingTop: "8px", borderTop: "1px solid var(--border)" }}>
                    PM: {project.manager.firstName} {project.manager.lastName}
                  </div>
                </div>
              </Link>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
