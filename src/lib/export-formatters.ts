export interface ExportMetadata {
  company: {
    name: string;
    logoUrl: string | null;
    address: string | null;
    confidentialityNotice: string;
  };
  project: {
    id: string;
    code: string;
    name: string;
    location: string;
    clientName: string | null;
    status: string;
    category: string;
  } | null;
  document: {
    title: string;
    referenceNumber: string | null;
    statusOrRevision: string | null;
    periodOrFilters: string | null;
  };
  generatedBy: {
    id: string;
    fullName: string;
    role: string;
    roleLabel: string;
  };
  generatedAt: {
    iso: string;
    display: string;
  };
  footer: {
    includeSignatureBlock: boolean;
  };
}

export interface SignaturePlaceholder {
  role: string;
  name?: string | null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatRoleLabel(role: string): string {
  return role
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function formatExportTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });
}

/**
 * Shared CSS for standalone print/PDF windows, including automatic Page X of Y
 * running footer counters supported by Chromium/modern print engines.
 */
export function getExportPrintStyles(): string {
  return `
    @page {
      size: A4;
      margin: 14mm 12mm 18mm 12mm;
      @bottom-right {
        content: "Page " counter(page) " of " counter(pages);
        font-family: Arial, sans-serif;
        font-size: 9px;
        color: #64748b;
      }
      @bottom-left {
        content: "Controlled Project Record";
        font-family: Arial, sans-serif;
        font-size: 9px;
        color: #64748b;
      }
    }
    .cms-export-hdr {
      border-bottom: 3px solid #0f172a;
      padding-bottom: 12px;
      margin-bottom: 18px;
      page-break-inside: avoid;
    }
    .cms-export-hdr-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
    }
    .cms-export-brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .cms-export-logo {
      max-height: 44px;
      max-width: 140px;
      object-fit: contain;
    }
    .cms-export-company {
      font-size: 17px;
      font-weight: 900;
      color: #0f172a;
      line-height: 1.2;
    }
    .cms-export-company-sub {
      font-size: 10px;
      color: #475569;
      margin-top: 2px;
    }
    .cms-export-doc-box {
      text-align: right;
      font-size: 11px;
      color: #334155;
      line-height: 1.45;
    }
    .cms-export-doc-title {
      font-size: 13px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: #0f172a;
    }
    .cms-export-meta-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px 14px;
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      font-size: 10px;
      color: #334155;
    }
    .cms-export-meta-label {
      font-weight: 700;
      text-transform: uppercase;
      color: #64748b;
      letter-spacing: 0.3px;
      display: block;
      font-size: 9px;
    }
    .cms-export-ftr {
      margin-top: 28px;
      padding-top: 10px;
      border-top: 1px solid #cbd5e1;
      font-size: 9.5px;
      color: #475569;
      page-break-inside: avoid;
    }
    .cms-export-ftr-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
    }
    .cms-export-conf {
      font-style: italic;
      color: #64748b;
      max-width: 72%;
      line-height: 1.4;
    }
    .cms-export-sig-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 12px;
      margin-bottom: 14px;
    }
    .cms-export-sig-box {
      border: 1px dashed #94a3b8;
      border-radius: 4px;
      padding: 8px 10px;
      min-height: 68px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      background: #fafafa;
    }
    .cms-export-sig-role {
      font-size: 9px;
      font-weight: 800;
      text-transform: uppercase;
      color: #0f172a;
    }
    .cms-export-sig-line {
      border-top: 1px solid #334155;
      margin-top: 24px;
      padding-top: 3px;
      font-size: 9px;
      color: #475569;
      display: flex;
      justify-content: space-between;
    }
    @media print {
      .cms-export-page-fallback {
        display: none;
      }
    }
  `;
}

/**
 * Generates standardized HTML header for print/PDF exports.
 * All metadata must originate from the server-side DB resolver.
 */
export function buildPrintHeaderHtml(meta: ExportMetadata): string {
  const logoHtml = meta.company.logoUrl
    ? `<img src="${escapeHtml(meta.company.logoUrl)}" alt="${escapeHtml(meta.company.name)}" class="cms-export-logo" />`
    : "";

  const metaItems: Array<{ label: string; value: string }> = [];
  if (meta.project) {
    metaItems.push({
      label: "Project",
      value: `${meta.project.name} (${meta.project.code})`,
    });
    metaItems.push({ label: "Location", value: meta.project.location });
    if (meta.project.clientName) {
      metaItems.push({ label: "Client", value: meta.project.clientName });
    }
  }
  if (meta.document.referenceNumber) {
    metaItems.push({ label: "Reference No.", value: meta.document.referenceNumber });
  }
  if (meta.document.statusOrRevision) {
    metaItems.push({ label: "Status / Rev", value: meta.document.statusOrRevision });
  }
  if (meta.document.periodOrFilters) {
    metaItems.push({ label: "Period / Filters", value: meta.document.periodOrFilters });
  }
  metaItems.push({
    label: "Generated By",
    value: `${meta.generatedBy.fullName} (${meta.generatedBy.roleLabel})`,
  });
  metaItems.push({ label: "Generated At", value: meta.generatedAt.display });

  return `
    <header class="cms-export-hdr">
      <div class="cms-export-hdr-top">
        <div class="cms-export-brand">
          ${logoHtml}
          <div>
            <div class="cms-export-company">${escapeHtml(meta.company.name)}</div>
            ${meta.company.address ? `<div class="cms-export-company-sub">${escapeHtml(meta.company.address)}</div>` : ""}
          </div>
        </div>
        <div class="cms-export-doc-box">
          <div class="cms-export-doc-title">${escapeHtml(meta.document.title)}</div>
          ${meta.document.referenceNumber ? `<div>Ref: <strong>${escapeHtml(meta.document.referenceNumber)}</strong></div>` : ""}
          ${meta.project ? `<div>Project ID: ${escapeHtml(meta.project.code)}</div>` : ""}
        </div>
      </div>
      <div class="cms-export-meta-grid">
        ${metaItems
          .map(
            (item) => `<div><span class="cms-export-meta-label">${escapeHtml(item.label)}</span>${escapeHtml(item.value)}</div>`
          )
          .join("")}
      </div>
    </header>
  `;
}

/**
 * Generates standardized HTML footer for print/PDF exports.
 * Page X of Y is injected automatically by @page CSS counters during printing.
 */
export function buildPrintFooterHtml(
  meta: ExportMetadata,
  signaturePlaceholders?: SignaturePlaceholder[]
): string {
  const showSigs =
    meta.footer.includeSignatureBlock &&
    Array.isArray(signaturePlaceholders) &&
    signaturePlaceholders.length > 0;

  const sigHtml = showSigs
    ? `<div class="cms-export-sig-grid">
        ${signaturePlaceholders!
          .map(
            (s) => `<div class="cms-export-sig-box">
              <div class="cms-export-sig-role">${escapeHtml(s.role)}</div>
              <div class="cms-export-sig-line">
                <span>${escapeHtml(s.name || "Signature")}</span>
                <span>Date: ____/____/____</span>
              </div>
            </div>`
          )
          .join("")}
      </div>`
    : "";

  const refSuffix = [meta.project?.code, meta.document.referenceNumber]
    .filter(Boolean)
    .join(" · ");

  return `
    <footer class="cms-export-ftr">
      ${sigHtml}
      <div class="cms-export-ftr-row">
        <div class="cms-export-conf">${escapeHtml(meta.company.confidentialityNotice)}</div>
        <div style="text-align:right;white-space:nowrap">
          ${refSuffix ? `<div><strong>${escapeHtml(refSuffix)}</strong></div>` : ""}
          <div>${escapeHtml(meta.generatedAt.display)}</div>
        </div>
      </div>
    </footer>
  `;
}

/**
 * Shared key-value metadata rows for Excel (.xlsx) and CSV exports.
 */
export function buildExportMetadataRows(meta: ExportMetadata): Array<[string, string]> {
  const rows: Array<[string, string]> = [
    ["Company", meta.company.name],
    ["Document Title", meta.document.title],
  ];
  if (meta.project) {
    rows.push(["Project Name", meta.project.name]);
    rows.push(["Project Code", meta.project.code]);
    rows.push(["Project Location", meta.project.location]);
    if (meta.project.clientName) {
      rows.push(["Client", meta.project.clientName]);
    }
  }
  if (meta.document.referenceNumber) {
    rows.push(["Reference No.", meta.document.referenceNumber]);
  }
  if (meta.document.statusOrRevision) {
    rows.push(["Status / Revision", meta.document.statusOrRevision]);
  }
  if (meta.document.periodOrFilters) {
    rows.push(["Period / Filters", meta.document.periodOrFilters]);
  }
  rows.push([
    "Generated By",
    `${meta.generatedBy.fullName} (${meta.generatedBy.roleLabel})`,
  ]);
  rows.push(["Generated At", meta.generatedAt.display]);
  return rows;
}

/**
 * Prepends shared metadata rows and appends a confidentiality footer row
 * for Excel (XLSX.utils.aoa_to_sheet) exports.
 */
export function prependExcelMetadataRows(
  meta: ExportMetadata,
  headers: string[],
  dataRows: Array<Array<string | number | boolean | null | undefined>>
): Array<Array<string | number | boolean | null | undefined>> {
  const metaRows = buildExportMetadataRows(meta).map(([k, v]) => [k, v]);
  return [
    ...metaRows,
    [],
    headers,
    ...dataRows,
    [],
    ["Confidentiality Notice", meta.company.confidentialityNotice],
  ];
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds an RFC-4180 CSV string with standardized server-side metadata header rows
 * and confidentiality footer row.
 */
export function buildCsvWithMetadata(
  meta: ExportMetadata,
  headers: string[],
  dataRows: Array<Array<unknown>>
): string {
  const rows = prependExcelMetadataRows(
    meta,
    headers,
    dataRows as Array<Array<string | number | boolean | null | undefined>>
  );
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
}
