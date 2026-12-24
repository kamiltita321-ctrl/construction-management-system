import { redirect } from "next/navigation";
import { requireAuth, hasGlobalProjectAccess } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import CompanySettingsForm from "./CompanySettingsForm";

export default async function CompanySettingsPage() {
  const session = await requireAuth();

  if (!hasGlobalProjectAccess(session.role)) {
    redirect("/forbidden");
  }

  const company = await prisma.company.findFirst({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      logoUrl: true,
      address: true,
      confidentialityNote: true,
    },
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      <div>
        <h2 style={{ fontSize: "24px", fontWeight: 700, letterSpacing: "-0.5px" }}>
          Company &amp; Export Settings
        </h2>
        <p style={{ fontSize: "14px", color: "var(--text-secondary)", marginTop: "4px" }}>
          Configure your organization profile used automatically by every server-verified print, PDF, Excel, and CSV export header and footer.
        </p>
      </div>

      <CompanySettingsForm initialCompany={company} />
    </div>
  );
}
