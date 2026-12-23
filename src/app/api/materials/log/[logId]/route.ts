import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth } from "@/lib/auth-server";
import { Role } from "@prisma/client";

const STOCK_EDIT_ROLES: Role[] = [
  Role.SYSTEM_ADMIN,
  Role.GENERAL_MANAGER,
  Role.DEPUTY_GENERAL_MANAGER,
  Role.VP_OF_CONSTRUCTION,
  Role.PROJECT_MANAGER,
];

function isLockedLog(referenceId: string | null) {
  if (!referenceId) return false;
  return referenceId.startsWith("ALLOCATION_") || referenceId.startsWith("VOUCHER_");
}

// PATCH /api/materials/log/[logId] - Edit a newly added STOCK_IN / STOCK_OUT entry
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ logId: string }> }
) {
  try {
    const auth = await verifyApiAuth(STOCK_EDIT_ROLES);
    if (!auth.authorized) return auth.response;

    const { logId } = await params;
    const body = await req.json();
    const { quantity, referenceId } = body;

    if (quantity === undefined) {
      return NextResponse.json({ error: "Quantity is required." }, { status: 400 });
    }

    const newAbsQty = Number(quantity);
    if (!Number.isFinite(newAbsQty) || newAbsQty <= 0) {
      return NextResponse.json({ error: "Quantity must be a positive number." }, { status: 400 });
    }

    const existing = await prisma.materialLog.findUnique({
      where: { id: logId },
      include: { material: { select: { id: true, stockCount: true, unit: true } } },
    });

    if (!existing) {
      return NextResponse.json({ error: "Stock log entry not found." }, { status: 404 });
    }

    if (isLockedLog(existing.referenceId)) {
      return NextResponse.json(
        { error: "Allocation and withdrawal voucher ledger entries cannot be edited directly." },
        { status: 400 }
      );
    }

    const newSignedQty = existing.actionType === "STOCK_IN" ? newAbsQty : -newAbsQty;
    const delta = Number((newSignedQty - existing.quantity).toFixed(4));

    if (existing.material.stockCount + delta < 0) {
      return NextResponse.json(
        {
          error: `Cannot reduce stock below 0. Current available stock: ${existing.material.stockCount} ${existing.material.unit}`,
        },
        { status: 400 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.materialLog.update({
        where: { id: logId },
        data: {
          quantity: newSignedQty,
          ...(referenceId !== undefined ? { referenceId: referenceId ? String(referenceId).trim() : null } : {}),
        },
      });

      if (delta !== 0) {
        await tx.material.update({
          where: { id: existing.materialId },
          data: { stockCount: { increment: delta } },
        });
      }
    });

    const updatedLog = await prisma.materialLog.findUnique({ where: { id: logId } });
    const updatedMaterial = await prisma.material.findUnique({ where: { id: existing.materialId } });

    return NextResponse.json({ log: updatedLog, material: updatedMaterial });
  } catch (error: any) {
    console.error("PATCH /api/materials/log/[logId] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/materials/log/[logId] - Remove a newly added STOCK_IN / STOCK_OUT entry and revert stock
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ logId: string }> }
) {
  try {
    const auth = await verifyApiAuth(STOCK_EDIT_ROLES);
    if (!auth.authorized) return auth.response;

    const { logId } = await params;

    const existing = await prisma.materialLog.findUnique({
      where: { id: logId },
      include: { material: { select: { id: true, stockCount: true, unit: true } } },
    });

    if (!existing) {
      return NextResponse.json({ error: "Stock log entry not found." }, { status: 404 });
    }

    if (isLockedLog(existing.referenceId)) {
      return NextResponse.json(
        { error: "Allocation and withdrawal voucher ledger entries cannot be removed directly." },
        { status: 400 }
      );
    }

    const revertDelta = -existing.quantity;
    if (existing.material.stockCount + revertDelta < 0) {
      return NextResponse.json(
        {
          error: `Cannot remove this restock entry because part of it is already allocated/used. Current unallocated stock: ${existing.material.stockCount} ${existing.material.unit}`,
        },
        { status: 400 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.materialLog.delete({ where: { id: logId } });
      await tx.material.update({
        where: { id: existing.materialId },
        data: { stockCount: { increment: revertDelta } },
      });
    });

    const updatedMaterial = await prisma.material.findUnique({ where: { id: existing.materialId } });

    return NextResponse.json({ success: true, material: updatedMaterial });
  } catch (error: any) {
    console.error("DELETE /api/materials/log/[logId] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
