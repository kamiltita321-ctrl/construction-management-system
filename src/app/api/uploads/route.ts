import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/db";
import { verifyApiAuth, isExecutive, requireProjectAccess, hasGlobalProjectAccess } from "@/lib/auth-server";
import { Role } from "@prisma/client";

export async function POST(req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role } = auth.session;
    // Office Engineers are read-only on documents (Level 3 shared only)
    if (role === Role.OFFICE_ENGINEER) {
      return NextResponse.json(
        { error: "Access denied. Office Engineers are restricted to read-only access for documents." },
        { status: 403 }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const title = formData.get("title") as string | null;
    const fileType = formData.get("fileType") as string | null;
    const projectId = formData.get("projectId") as string | null;
    const confidentialityLevelRaw = formData.get("confidentialityLevel") as string | null;
    const referenceNumber = (formData.get("referenceNumber") as string | null)?.trim() || "";
    const documentDate = (formData.get("documentDate") as string | null)?.trim() || "";

    if (!file || !title || !fileType || !projectId) {
      return NextResponse.json(
        { error: "Missing required fields: file, title, fileType, projectId" },
        { status: 400 }
      );
    }

    // Spec §1: Every document requires a unique Reference Number and Date stamp
    if (!referenceNumber) {
      return NextResponse.json(
        { error: "A unique Reference Number is required for every document." },
        { status: 400 }
      );
    }

    if (!documentDate) {
      return NextResponse.json(
        { error: "A Document Date stamp is required for every document." },
        { status: 400 }
      );
    }

    const parsedDocDate = new Date(documentDate);
    if (isNaN(parsedDocDate.getTime())) {
      return NextResponse.json(
        { error: "Invalid Document Date value." },
        { status: 400 }
      );
    }

    const confidentialityLevel = parseInt(confidentialityLevelRaw || "3", 10);
    if (![1, 2, 3].includes(confidentialityLevel)) {
      return NextResponse.json(
        { error: "Confidentiality level must be 1 (Head Office), 2 (PM+), or 3 (Shared)." },
        { status: 400 }
      );
    }

    // Strict RBAC on upload confidentiality level
    const isExec = isExecutive(role as Role);
    if (confidentialityLevel === 1 && !hasGlobalProjectAccess(role)) {
      return NextResponse.json(
        { error: "Only Head Office (GM, DGM, VP) roles can upload Level 1 (Confidential) documents." },
        { status: 403 }
      );
    }
    if (confidentialityLevel === 2 && !hasGlobalProjectAccess(role) && role !== Role.PROJECT_MANAGER) {
      return NextResponse.json(
        { error: "Only Project Managers or Head Office can upload Level 2 documents." },
        { status: 403 }
      );
    }

    // File size limit: 25 MB
    if (file.size === 0) {
      return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
    }
    if (file.size > 25 * 1024 * 1024) {
      return NextResponse.json({ error: "File exceeds the 25 MB maximum size limit." }, { status: 400 });
    }

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    // Strict project isolation: user must be explicitly assigned (or GM, DGM, VP)
    const access = await requireProjectAccess(auth.session.userId, role, projectId);
    if (!access.allowed) return access.response;

    // Enforce unique reference number per project
    const dupRef = await prisma.document.findFirst({
      where: { projectId, referenceNumber },
      select: { id: true },
    });
    if (dupRef) {
      return NextResponse.json(
        { error: `Reference Number "${referenceNumber}" already exists on this project. Must be unique.` },
        { status: 409 }
      );
    }

    // Read file bytes
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    // Save under public/uploads/projects/[projectId]
    const relativeUploadDir = join("uploads", "projects", projectId);
    const absoluteUploadDir = join(process.cwd(), "public", relativeUploadDir);

    await mkdir(absoluteUploadDir, { recursive: true });

    const sanitizedFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const uniqueFileName = `${Date.now()}_${sanitizedFileName}`;
    const absoluteFilePath = join(absoluteUploadDir, uniqueFileName);
    const fileUrl = `/${relativeUploadDir}/${uniqueFileName}`.replace(/\\/g, "/");

    await writeFile(absoluteFilePath, buffer);

    const document = await prisma.document.create({
      data: {
        title: title.trim(),
        fileUrl,
        fileType,
        fileSize: file.size,
        projectId,
        uploadedBy: `${auth.session.firstName} ${auth.session.lastName}`,
        confidentialityLevel,
        referenceNumber,
        documentDate: parsedDocDate,
      },
    });

    return NextResponse.json({
      document: {
        ...document,
        createdAt: document.createdAt.toISOString(),
        documentDate: document.documentDate ? document.documentDate.toISOString().split("T")[0] : null,
      },
    }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/uploads error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
