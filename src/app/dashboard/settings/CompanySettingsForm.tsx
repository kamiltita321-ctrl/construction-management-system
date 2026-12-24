"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface CompanyData {
  id: string;
  name: string;
  logoUrl: string | null;
  address: string | null;
  confidentialityNote: string | null;
}

export default function CompanySettingsForm({
  initialCompany,
}: {
  initialCompany: CompanyData | null;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialCompany?.name ?? "");
  const [logoUrl, setLogoUrl] = useState(initialCompany?.logoUrl ?? "");
  const [address, setAddress] = useState(initialCompany?.address ?? "");
  const [confidentialityNote, setConfidentialityNote] = useState(
    initialCompany?.confidentialityNote ?? ""
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setMessage({ type: "err", text: "Company name is required." });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/company", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          logoUrl: logoUrl.trim() || null,
          address: address.trim() || null,
          confidentialityNote: confidentialityNote.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: "err", text: data.error || "Failed to save company settings." });
      } else {
        setMessage({
          type: "ok",
          text: "Company settings saved. All print/PDF and Excel/CSV exports will now pull these values from the database.",
        });
        router.refresh();
      }
    } catch {
      setMessage({ type: "err", text: "Network error while saving company settings." });
    } finally {
      setSaving(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "10px 12px",
    borderRadius: "var(--radius-sm)",
    border: "1px solid var(--border)",
    background: "var(--bg-base)",
    color: "var(--text-primary)",
    fontSize: "14px",
    fontFamily: "inherit",
  };

  return (
    <form onSubmit={handleSubmit} className="glass-panel" style={{ padding: "28px", maxWidth: "680px", display: "flex", flexDirection: "column", gap: "18px" }}>
      <div>
        <label style={{ display: "block", fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>
          Company Name *
        </label>
        <input
          type="text"
          required
          placeholder="e.g., Horizon Construction Group"
          value={name}
          onChange={(e) => setName(e.target.value)}
          style={inputStyle}
        />
      </div>

      <div>
        <label style={{ display: "block", fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>
          Company Logo URL (Optional)
        </label>
        <input
          type="text"
          placeholder="https://example.com/logo.png or /uploads/logo.png"
          value={logoUrl}
          onChange={(e) => setLogoUrl(e.target.value)}
          style={inputStyle}
        />
        {logoUrl.trim() && /^(https?:\/\/|\/)/i.test(logoUrl.trim()) && (
          <div style={{ marginTop: "10px", padding: "10px", background: "#fff", borderRadius: "var(--radius-sm)", display: "inline-block" }}>
            <img
              src={logoUrl.trim()}
              alt="Company logo preview"
              style={{ maxHeight: "48px", maxWidth: "180px", objectFit: "contain", display: "block" }}
            />
          </div>
        )}
      </div>

      <div>
        <label style={{ display: "block", fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>
          Head Office Address (Optional)
        </label>
        <input
          type="text"
          placeholder="123 Main Blvd, Suite 400, City"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          style={inputStyle}
        />
      </div>

      <div>
        <label style={{ display: "block", fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>
          Export Confidentiality Notice (Optional)
        </label>
        <textarea
          rows={3}
          placeholder="Confidential: For authorized project stakeholders only. Unauthorized reproduction or distribution is prohibited."
          value={confidentialityNote}
          onChange={(e) => setConfidentialityNote(e.target.value)}
          style={inputStyle}
        />
      </div>

      {message && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "var(--radius-sm)",
            fontSize: "13px",
            fontWeight: 600,
            border: `1px solid ${message.type === "ok" ? "var(--success)" : "var(--error)"}`,
            backgroundColor: message.type === "ok" ? "rgba(34,197,94,0.1)" : "rgba(239,68,68,0.1)",
            color: message.type === "ok" ? "var(--success)" : "var(--error)",
          }}
        >
          {message.text}
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="submit"
          disabled={saving}
          className="btn btn-primary"
          style={{ backgroundColor: "var(--accent)", border: "none", padding: "10px 20px" }}
        >
          {saving ? "Saving..." : "Save Company Settings"}
        </button>
      </div>
    </form>
  );
}
