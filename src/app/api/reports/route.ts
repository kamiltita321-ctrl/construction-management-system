import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, buildChildProjectScopeWhere, requireProjectAccess } from "@/lib/auth-server";
import { Role } from "@prisma/client";
import { activateProjectIfPlanning } from "@/lib/project-status";

// GET /api/reports - Fetch daily reports for projects
export async function GET(req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;
    const url = new URL(req.url);
    const projectId = url.searchParams.get("projectId");

    // Strict project isolation: GM/DGM/VP see all; everyone else sees ONLY assigned projects
    const scopeWhere = buildChildProjectScopeWhere(userId, role);
    const reports = await prisma.dailyReport.findMany({
      where: {
        ...scopeWhere,
        ...(projectId ? { projectId } : {}),
      },
      include: {
        project: { select: { id: true, name: true, code: true } },
        submitter: { select: { firstName: true, lastName: true } },
        materialUsage: true,
        photos: true,
      },
      orderBy: { reportDate: "desc" },
    });

    return NextResponse.json({ reports });
  } catch (error: any) {
    console.error("GET /api/reports error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/reports - Create new Daily Report (Site Engineer / Office Engineer submits)
export async function POST(req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId } = auth.session;

    // Spec §4: Site Engineer (or Office Engineer) encodes daily site reports
    if (role !== Role.SITE_ENGINEER && role !== Role.OFFICE_ENGINEER) {
      return NextResponse.json(
        { error: "Access denied. Only Site Engineers or Office Engineers can submit daily reports." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { projectId, reportDate, workCompleted, issuesFaced, weather, photos, materials, dailyCost, dailyProfit, lagReason } = body;

    if (!projectId || !reportDate || !workCompleted) {
      return NextResponse.json(
        { error: "Missing required fields: projectId, reportDate, workCompleted" },
        { status: 400 }
      );
    }

    const access = await requireProjectAccess(userId, role, projectId);
    if (!access.allowed) return access.response;

    const parsedDate = new Date(reportDate);

    // Check if daily report already exists for this project on this date
    const exists = await prisma.dailyReport.findFirst({
      where: { projectId, reportDate: parsedDate },
    });

    if (exists) {
      return NextResponse.json(
        { error: "A daily report has already been logged for this project on this date" },
        { status: 400 }
      );
    }

    // Process daily report creation in a Prisma transaction
    const result = await prisma.$transaction(async (tx) => {
      const report = await tx.dailyReport.create({
        data: {
          projectId,
          reportDate: parsedDate,
          workCompleted,
          issuesFaced: issuesFaced || null,
          weather: weather || null,
          submitterId: userId,
          isApproved: false,
          dailyCost: dailyCost ? parseFloat(dailyCost) : null,
          dailyProfit: dailyProfit ? parseFloat(dailyProfit) : null,
          lagReason: lagReason?.trim() || null,
        },
      });

      if (photos && Array.isArray(photos)) {
        for (const photo of photos) {
          await tx.reportPhoto.create({
            data: {
              fileUrl: photo.fileUrl,
              caption: photo.caption || null,
              dailyReportId: report.id,
            },
          });
        }
      }

      if (materials && Array.isArray(materials)) {
        for (const mat of materials) {
          const { materialId, quantityUsed } = mat;
          const usage = parseFloat(quantityUsed);
          if (isNaN(usage) || usage <= 0) continue;

          const dbMaterial = await tx.material.findUnique({ where: { id: materialId } });
          if (!dbMaterial) continue;

          await tx.reportMaterialUsage.create({
            data: { dailyReportId: report.id, materialName: dbMaterial.name, quantityUsed: usage },
          });

          const allocation = await tx.materialAllocation.findFirst({
            where: { projectId, materialId },
          });
          if (allocation) {
            await tx.materialAllocation.update({
              where: { id: allocation.id },
              data: { consumedQty: { increment: usage } },
            });
          }
        }
      }

      return report;
    });

    // Automatically move project from PLANNING to ACTIVE on first daily report
    await activateProjectIfPlanning(projectId, "First daily site report submitted");

    return NextResponse.json({ report: result }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/reports error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
