import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess, requireProjectAccess } from "@/lib/auth-server";
import { Role } from "@prisma/client";
import { activateProjectIfPlanning, checkAndCompleteProject } from "@/lib/project-status";

// GET /api/projects/[id]/withdrawal-vouchers - Authorized list of withdrawal vouchers
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;
    const { id } = await params;
    const { role, userId } = auth.session;

    const project = await prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        managerId: true,
        engineers: { select: { id: true } },
      },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }

    const canView =
      hasGlobalProjectAccess(role) ||
      (role === Role.PROJECT_MANAGER && project.managerId === userId) ||
      project.engineers.some((e) => e.id === userId);

    if (!canView) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const vouchers = await prisma.withdrawalVoucher.findMany({
      where: { projectId: id },
      include: {
        material: { select: { id: true, name: true, unit: true } },
        requestedBy: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ vouchers });
  } catch (error: any) {
    console.error("GET /api/projects/[id]/withdrawal-vouchers error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/projects/[id]/withdrawal-vouchers - Site Engineer submits withdrawal request
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { userId, role, firstName, lastName } = auth.session;

    // Spec §3: Site Engineer submits material withdrawal vouchers
    if (role !== Role.SITE_ENGINEER) {
      return NextResponse.json(
        { error: "Only Site Engineers can submit material withdrawal vouchers." },
        { status: 403 }
      );
    }

    const access = await requireProjectAccess(userId, role, id);
    if (!access.allowed) return access.response;

    const body = await req.json();
    const { materialId, quantity, purpose } = body;

    if (!materialId || quantity === undefined || quantity === null || quantity === "") {
      return NextResponse.json(
        { error: "Missing required fields: materialId, quantity" },
        { status: 400 }
      );
    }

    const parsedQty = Number(quantity);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      return NextResponse.json(
        { error: "Quantity must be a positive number greater than 0." },
        { status: 400 }
      );
    }

    // Verify project and material allocation
    const allocation = await prisma.materialAllocation.findFirst({
      where: { projectId: id, materialId },
      include: {
        material: { select: { name: true, unit: true } },
        project: {
          select: {
            id: true,
            managerId: true,
            engineers: { select: { id: true, role: true } },
          },
        },
      },
    });

    if (!allocation) {
      return NextResponse.json(
        { error: "Material is not allocated to this project." },
        { status: 400 }
      );
    }

    const remaining = allocation.allocatedQty - allocation.consumedQty;
    if (parsedQty > remaining) {
      return NextResponse.json(
        {
          error: `Requested quantity (${parsedQty}) exceeds remaining project allocation (${remaining} ${allocation.material.unit}).`,
        },
        { status: 400 }
      );
    }

    // Notify Construction Engineer(s) on this project (or fallback active CEs)
    let ceIds = allocation.project.engineers
      .filter((e) => e.role === Role.CONSTRUCTION_ENGINEER)
      .map((e) => e.id);

    if (ceIds.length === 0) {
      const fallbackCEs = await prisma.user.findMany({
        where: { role: Role.CONSTRUCTION_ENGINEER, isActive: true },
        select: { id: true },
      });
      ceIds = fallbackCEs.map((c) => c.id);
    }

    const createdId = await prisma.$transaction(async (tx) => {
      const created = await tx.withdrawalVoucher.create({
        data: {
          projectId: id,
          materialId,
          quantity: parsedQty,
          purpose: purpose ? String(purpose).trim() : null,
          status: "PENDING_CE",
          requestedById: userId,
        },
        select: { id: true },
      });

      if (ceIds.length > 0) {
        await tx.notification.createMany({
          data: ceIds.map((ceId) => ({
            userId: ceId,
            title: `Withdrawal Voucher: ${allocation.material.name}`,
            message: `Site Engineer ${firstName} ${lastName} requested ${parsedQty} ${allocation.material.unit}. Awaiting CE validation.`,
            link: `/dashboard/projects/${id}`,
          })),
        });
      }

      return created.id;
    });

    const voucher = await prisma.withdrawalVoucher.findUnique({
      where: { id: createdId },
      include: {
        material: { select: { id: true, name: true, unit: true } },
        requestedBy: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
      },
    });

    return NextResponse.json({ voucher }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/projects/[id]/withdrawal-vouchers error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PATCH /api/projects/[id]/withdrawal-vouchers - Strict sequential workflow:
// PENDING_CE (CE validates/rejects) -> PENDING_PM (PM authorizes/rejects) -> APPROVED / REJECTED
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { userId, role, firstName, lastName } = auth.session;
    const access = await requireProjectAccess(userId, role, id);
    if (!access.allowed) return access.response;

    const body = await req.json();
    const { voucherId, action, notes } = body;

    if (!voucherId || !action) {
      return NextResponse.json({ error: "Missing voucherId or action" }, { status: 400 });
    }

    const voucher = await prisma.withdrawalVoucher.findUnique({
      where: { id: voucherId },
      include: {
        material: { select: { name: true, unit: true } },
        project: { select: { id: true, managerId: true } },
      },
    });

    if (!voucher || voucher.projectId !== id) {
      return NextResponse.json({ error: "Voucher not found" }, { status: 404 });
    }

    const currentStatus = voucher.status;
    if (currentStatus === "APPROVED" || currentStatus === "REJECTED") {
      return NextResponse.json(
        { error: `This withdrawal voucher is already ${currentStatus.toLowerCase()} and locked.` },
        { status: 400 }
      );
    }

    const isCE = role === Role.CONSTRUCTION_ENGINEER;
    const isPM = role === Role.PROJECT_MANAGER;
    const actorName = `${firstName} ${lastName}`;
    const trimmedNotes = notes ? String(notes).trim() : null;
    const pageLink = `/dashboard/projects/${id}`;
    const notifTitle = `Withdrawal Voucher: ${voucher.material.name}`;

    let updateData: Record<string, unknown> = {};
    let shouldDeduct = false;
    const notificationsToCreate: Array<{ userId: string; title: string; message: string; link: string }> = [];

    if (action === "CE_APPROVE") {
      if (!isCE) {
        return NextResponse.json(
          { error: "Only the Construction Engineer can validate withdrawal vouchers." },
          { status: 403 }
        );
      }
      if (currentStatus !== "PENDING_CE") {
        return NextResponse.json(
          { error: `Cannot validate voucher at status "${currentStatus}".` },
          { status: 400 }
        );
      }
      updateData = { status: "PENDING_PM", ceNotes: trimmedNotes };
      notificationsToCreate.push({
        userId: voucher.project.managerId,
        title: notifTitle,
        message: `Validated by Construction Engineer ${actorName} (${voucher.quantity} ${voucher.material.unit}). Awaiting PM authorization.`,
        link: pageLink,
      });
    } else if (action === "CE_REJECT") {
      if (!isCE) {
        return NextResponse.json(
          { error: "Only the Construction Engineer can reject withdrawal vouchers at validation stage." },
          { status: 403 }
        );
      }
      if (currentStatus !== "PENDING_CE") {
        return NextResponse.json(
          { error: `Cannot reject voucher at status "${currentStatus}".` },
          { status: 400 }
        );
      }
      if (!trimmedNotes) {
        return NextResponse.json(
          { error: "A rejection reason (notes) is required." },
          { status: 400 }
        );
      }
      updateData = { status: "REJECTED", ceNotes: trimmedNotes };
      notificationsToCreate.push({
        userId: voucher.requestedById,
        title: notifTitle,
        message: `Rejected by Construction Engineer ${actorName}: "${trimmedNotes.substring(0, 120)}"`,
        link: pageLink,
      });
    } else if (action === "PM_APPROVE") {
      if (!isPM) {
        return NextResponse.json(
          { error: "Only the Project Manager can authorize material withdrawal release." },
          { status: 403 }
        );
      }
      if (voucher.project.managerId !== userId) {
        return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
      }
      if (currentStatus !== "PENDING_PM") {
        return NextResponse.json(
          { error: `Cannot authorize voucher at status "${currentStatus}". Construction Engineer validation is required first.` },
          { status: 400 }
        );
      }
      updateData = { status: "APPROVED", pmNotes: trimmedNotes, approverId: userId };
      shouldDeduct = true;
      notificationsToCreate.push({
        userId: voucher.requestedById,
        title: notifTitle,
        message: `Authorized for release by Project Manager ${actorName} (${voucher.quantity} ${voucher.material.unit}).`,
        link: pageLink,
      });
    } else if (action === "PM_REJECT") {
      if (!isPM) {
        return NextResponse.json(
          { error: "Only the Project Manager can reject withdrawal vouchers at authorization stage." },
          { status: 403 }
        );
      }
      if (voucher.project.managerId !== userId) {
        return NextResponse.json({ error: "You do not manage this project." }, { status: 403 });
      }
      if (currentStatus !== "PENDING_PM") {
        return NextResponse.json(
          { error: `Cannot reject voucher at status "${currentStatus}".` },
          { status: 400 }
        );
      }
      if (!trimmedNotes) {
        return NextResponse.json(
          { error: "A rejection reason (notes) is required." },
          { status: 400 }
        );
      }
      updateData = { status: "REJECTED", pmNotes: trimmedNotes, approverId: userId };
      notificationsToCreate.push({
        userId: voucher.requestedById,
        title: notifTitle,
        message: `Rejected by Project Manager ${actorName}: "${trimmedNotes.substring(0, 120)}"`,
        link: pageLink,
      });
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }

    // Atomic update with optimistic lock & allocation check (TiDB-safe: no `include` inside tx)
    const txResult = await prisma.$transaction(async (tx) => {
      if (shouldDeduct) {
        const allocation = await tx.materialAllocation.findFirst({
          where: { projectId: voucher.projectId, materialId: voucher.materialId },
          select: { id: true, allocatedQty: true, consumedQty: true },
        });
        if (!allocation) {
          return { error: "Material allocation not found for this project.", status: 400 };
        }
        const remaining = allocation.allocatedQty - allocation.consumedQty;
        if (voucher.quantity > remaining) {
          return {
            error: `Insufficient remaining allocation. Available: ${remaining} ${voucher.material.unit}`,
            status: 400,
          };
        }
        await tx.materialAllocation.update({
          where: { id: allocation.id },
          data: { consumedQty: { increment: voucher.quantity } },
        });
        await tx.materialLog.create({
          data: {
            materialId: voucher.materialId,
            quantity: -voucher.quantity,
            actionType: "STOCK_OUT",
            referenceId: `VOUCHER_${voucher.id}`,
          },
        });
      }

      const result = await tx.withdrawalVoucher.updateMany({
        where: { id: voucherId, projectId: id, status: currentStatus },
        data: updateData,
      });

      if (result.count === 0) {
        return { error: "This voucher was modified by another user. Please refresh.", status: 409 };
      }

      if (notificationsToCreate.length > 0) {
        await tx.notification.createMany({ data: notificationsToCreate });
      }

      return { ok: true as const };
    });

    if (!("ok" in txResult)) {
      return NextResponse.json({ error: txResult.error }, { status: txResult.status });
    }

    // Automatic project status lifecycle
    if (action === "PM_APPROVE") {
      await activateProjectIfPlanning(voucher.projectId, `Withdrawal voucher for "${voucher.material.name}" approved`);
      await checkAndCompleteProject(voucher.projectId);
    } else if (action === "CE_REJECT" || action === "PM_REJECT") {
      await checkAndCompleteProject(voucher.projectId);
    }

    const updated = await prisma.withdrawalVoucher.findUnique({
      where: { id: voucherId },
      include: {
        material: { select: { id: true, name: true, unit: true } },
        requestedBy: { select: { firstName: true, lastName: true, role: true } },
        approver: { select: { firstName: true, lastName: true } },
      },
    });

    return NextResponse.json({ voucher: updated });
  } catch (error: any) {
    console.error("PATCH /api/projects/[id]/withdrawal-vouchers error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
