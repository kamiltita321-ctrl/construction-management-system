import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir, unlink } from "fs/promises";
import { join, extname, basename } from "path";
import { prisma } from "@/lib/db";
import { verifyApiAuth } from "@/lib/auth-server";
import { Role } from "@prisma/client";
import {
  ALLOWED_LETTER_EXTENSIONS,
  ALLOWED_LETTER_MIME_TYPES,
  MAX_LETTER_SIZE_BYTES,
  isValidInternalUploadUrl,
} from "@/lib/change-order-utils";

function canManageLetter(
  role: Role,
  userId: string,
  co: { workflowStage: string; requesterId: string; project: { managerId: string } }
) {
  // Never allow modifying/deleting letter once Completed
  if (co.workflowStage === "COMPLETED") {
    return { allowed: false, reason: "Consultant request letter is locked after completion." };
  }
  // Only the initiating Project Manager can upload/update/remove the consultant request letter
  if (role === Role.PROJECT_MANAGER && (co.requesterId === userId || co.project.managerId === userId)) {
    if (co.workflowStage === "INITIATED") {
      return { allowed: true };
    }
    return { allowed: false, reason: "Consultant request letter can only be modified while in Draft (PM) stage." };
  }
  return { allowed: false, reason: "Only the Project Manager can upload or modify the consultant request letter." };
}

// POST /api/change-orders/[id]/letter - Upload validated consultant request letter
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId, firstName, lastName } = auth.session;

    const co = await prisma.changeOrder.findUnique({
      where: { id },
      include: { project: { select: { managerId: true } } },
    });

    if (!co) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }

    const perm = canManageLetter(role as Role, userId, co);
    if (!perm.allowed) {
      return NextResponse.json({ error: perm.reason }, { status: 403 });
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
    }

    if (file.size === 0) {
      return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
    }

    if (file.size > MAX_LETTER_SIZE_BYTES) {
      return NextResponse.json(
        { error: "File exceeds the 10 MB maximum size limit." },
        { status: 400 }
      );
    }

    const ext = extname(file.name).toLowerCase();
    if (!ALLOWED_LETTER_EXTENSIONS.includes(ext)) {
      return NextResponse.json(
        { error: `Invalid file type "${ext}". Accepted types: ${ALLOWED_LETTER_EXTENSIONS.join(", ")}` },
        { status: 400 }
      );
    }

    if (file.type && !ALLOWED_LETTER_MIME_TYPES.includes(file.type)) {
      return NextResponse.json(
        { error: `Unsupported file MIME type "${file.type}". Upload a PDF, image (PNG/JPG), or Word document.` },
        { status: 400 }
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const relativeDir = join("uploads", "change-orders", id);
    const absoluteDir = join(process.cwd(), "public", relativeDir);
    await mkdir(absoluteDir, { recursive: true });

    const safeBase = basename(file.name).replace(/[^a-zA-Z0-9._-]/g, "_");
    const uniqueFileName = `${Date.now()}_${safeBase}`;
    const absolutePath = join(absoluteDir, uniqueFileName);
    const fileUrl = `/${relativeDir}/${uniqueFileName}`.replace(/\\/g, "/");

    await writeFile(absolutePath, buffer);

    const actorName = `${firstName} ${lastName}`;

    await prisma.changeOrder.update({
      where: { id },
      data: { requestLetterUrl: fileUrl },
      select: { id: true },
    });

    await prisma.changeOrderHistory.create({
      data: {
        changeOrderId: id,
        fromStage: co.workflowStage,
        toStage: co.workflowStage,
        action: "ATTACH_LETTER",
        actorId: userId,
        actorName,
        actorRole: role,
        note: `Uploaded consultant request letter: ${safeBase}`,
      },
      select: { id: true },
    });

    const fresh = await prisma.changeOrder.findUnique({
      where: { id },
      include: {
        project: { select: { name: true, code: true, budget: true } },
        requester: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
        history: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ changeOrder: fresh, fileUrl }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/change-orders/[id]/letter error:", error);
    if (error?.code === "EROFS" || error?.code === "EACCES") {
      return NextResponse.json(
        { error: "Server filesystem is read-only — cannot save uploaded letter directly to disk in this environment." },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/change-orders/[id]/letter - Remove letter (locked after forwarding to Consultant)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { role, userId, firstName, lastName } = auth.session;

    const co = await prisma.changeOrder.findUnique({
      where: { id },
      include: { project: { select: { managerId: true } } },
    });

    if (!co) {
      return NextResponse.json({ error: "Change order not found." }, { status: 404 });
    }

    const perm = canManageLetter(role as Role, userId, co);
    if (!perm.allowed) {
      return NextResponse.json({ error: perm.reason }, { status: 403 });
    }

    if (!co.requestLetterUrl) {
      return NextResponse.json({ error: "No consultant request letter is attached." }, { status: 400 });
    }

    // Best-effort cleanup on disk only if path is safely inside public/uploads
    if (isValidInternalUploadUrl(co.requestLetterUrl)) {
      const diskPath = join(process.cwd(), "public", co.requestLetterUrl.replace(/^\/+/, ""));
      await unlink(diskPath).catch(() => {});
    }

    const actorName = `${firstName} ${lastName}`;

    await prisma.changeOrder.update({
      where: { id },
      data: { requestLetterUrl: null },
      select: { id: true },
    });

    await prisma.changeOrderHistory.create({
      data: {
        changeOrderId: id,
        fromStage: co.workflowStage,
        toStage: co.workflowStage,
        action: "REMOVE_LETTER",
        actorId: userId,
        actorName,
        actorRole: role,
        note: "Removed consultant request letter.",
      },
      select: { id: true },
    });

    const fresh = await prisma.changeOrder.findUnique({
      where: { id },
      include: {
        project: { select: { name: true, code: true, budget: true } },
        requester: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
        history: { orderBy: { createdAt: "desc" } },
        comments: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ changeOrder: fresh });
  } catch (error: any) {
    console.error("DELETE /api/change-orders/[id]/letter error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
