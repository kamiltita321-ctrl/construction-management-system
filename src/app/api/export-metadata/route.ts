import { NextRequest, NextResponse } from "next/server";
import { getAuthorizedExportMetadata } from "@/lib/export-metadata";

/**
 * GET /api/export-metadata
 * Returns authoritative server-side export/print metadata directly from the database.
 * Rejects unassigned project access or non-executive global exports with 403 Forbidden.
 *
 * Allowed query params (context only — identity fields are always read from DB):
 * - projectId
 * - title
 * - ref
 * - status
 * - period
 * - includeSignatures ("true" | "false")
 */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const projectId = sp.get("projectId");
    const documentTitle = sp.get("title") || "Official Project Record";
    const referenceNumber = sp.get("ref");
    const statusOrRevision = sp.get("status");
    const periodOrFilters = sp.get("period");
    const includeSignatureBlock = sp.get("includeSignatures") === "true";

    const result = await getAuthorizedExportMetadata({
      projectId,
      documentTitle,
      referenceNumber,
      statusOrRevision,
      periodOrFilters,
      includeSignatureBlock,
    });

    if (!result.ok) {
      return result.response;
    }

    return NextResponse.json({ metadata: result.metadata });
  } catch (error) {
    console.error("GET /api/export-metadata error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
