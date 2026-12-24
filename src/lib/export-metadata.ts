import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  verifyApiAuth,
  canUserAccessProject,
  hasGlobalProjectAccess,
} from "@/lib/auth-server";
import {
  type ExportMetadata,
  formatExportTimestamp,
  formatRoleLabel,
} from "@/lib/export-formatters";

const DEFAULT_CONFIDENTIALITY =
  "Confidential: For authorized project stakeholders only. Unauthorized reproduction or distribution is prohibited.";

export interface ExportMetadataRequest {
  projectId?: string | null;
  documentTitle: string;
  referenceNumber?: string | null;
  statusOrRevision?: string | null;
  periodOrFilters?: string | null;
  includeSignatureBlock?: boolean;
}

export type ExportMetadataResult =
  | { ok: true; metadata: ExportMetadata }
  | { ok: false; response: Response };

/**
 * Server-only helper that verifies authentication, role privilege, and project assignment
 * BEFORE querying Company, Project, and User metadata directly from the database.
 * Never trusts client-submitted company, project, client, or user identity fields.
 */
export async function getAuthorizedExportMetadata(
  req: ExportMetadataRequest
): Promise<ExportMetadataResult> {
  const auth = await verifyApiAuth();
  if (!auth.authorized) {
    return { ok: false, response: auth.response };
  }

  const { userId, role } = auth.session;

  let projectRecord: {
    id: string;
    code: string;
    name: string;
    location: string;
    clientName: string | null;
    status: string;
    category: string;
    company: {
      name: string;
      logoUrl: string | null;
      address: string | null;
      confidentialityNote: string | null;
    } | null;
  } | null = null;

  if (req.projectId) {
    const allowed = await canUserAccessProject(
      userId,
      role as Role,
      req.projectId
    );
    if (!allowed) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Forbidden: You are not authorized to export data for this project." },
          { status: 403 }
        ),
      };
    }

    projectRecord = await prisma.project.findUnique({
      where: { id: req.projectId },
      select: {
        id: true,
        code: true,
        name: true,
        location: true,
        clientName: true,
        status: true,
        category: true,
        company: {
          select: {
            name: true,
            logoUrl: true,
            address: true,
            confidentialityNote: true,
          },
        },
      },
    });

    if (!projectRecord) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Project not found" }, { status: 404 }),
      };
    }
  } else if (!hasGlobalProjectAccess(role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: projectId is required for non-executive exports." },
        { status: 403 }
      ),
    };
  }

  const [dbUser, fallbackCompany] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true, role: true },
    }),
    projectRecord?.company
      ? Promise.resolve(null)
      : prisma.company.findFirst({
          orderBy: { createdAt: "asc" },
          select: {
            name: true,
            logoUrl: true,
            address: true,
            confidentialityNote: true,
          },
        }),
  ]);

  if (!dbUser) {
    return {
      ok: false,
      response: NextResponse.json({ error: "User record not found" }, { status: 401 }),
    };
  }

  const company = projectRecord?.company ?? fallbackCompany;
  const nowIso = new Date().toISOString();

  const metadata: ExportMetadata = {
    company: {
      name: company?.name ?? "Organization Not Configured",
      logoUrl: company?.logoUrl ?? null,
      address: company?.address ?? null,
      confidentialityNotice:
        company?.confidentialityNote?.trim() || DEFAULT_CONFIDENTIALITY,
    },
    project: projectRecord
      ? {
          id: projectRecord.id,
          code: projectRecord.code,
          name: projectRecord.name,
          location: projectRecord.location,
          clientName: projectRecord.clientName,
          status: projectRecord.status,
          category: projectRecord.category,
        }
      : null,
    document: {
      title: req.documentTitle.trim() || "Project Export",
      referenceNumber: req.referenceNumber?.trim() || null,
      statusOrRevision: req.statusOrRevision?.trim() || null,
      periodOrFilters: req.periodOrFilters?.trim() || null,
    },
    generatedBy: {
      id: dbUser.id,
      fullName: `${dbUser.firstName} ${dbUser.lastName}`.trim(),
      role: dbUser.role,
      roleLabel: formatRoleLabel(dbUser.role),
    },
    generatedAt: {
      iso: nowIso,
      display: formatExportTimestamp(nowIso),
    },
    footer: {
      includeSignatureBlock: Boolean(req.includeSignatureBlock),
    },
  };

  return { ok: true, metadata };
}
