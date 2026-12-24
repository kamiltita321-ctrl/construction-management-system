import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, isExecutive } from "@/lib/auth-server";
import { Role } from "@prisma/client";

const ALLOC_ROLES: Role[] = [
  Role.SYSTEM_ADMIN,
  Role.GENERAL_MANAGER,
  Role.DEPUTY_GENERAL_MANAGER,
  Role.VP_OF_CONSTRUCTION,
  Role.PROJECT_MANAGER,
];

// PATCH /api/materials/allocations/[allocId] - Edit allocated quantity for a project
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ allocId: string }> }
) {
  try {
    const auth = await verifyApiAuth(ALLOC_ROLES);
    if (!auth.authorized) return auth.response;

    const { allocId } = await params;
    const { role, userId } = auth.session;
    const body = await req.json();
    const { allocatedQty } = body;

    const newQty = Number(allocatedQty);
    if (!Number.isFinite(newQty) || newQty <= 0) {
      return NextResponse.json(
        { error: "Allocated quantity must be a positive number." },
        { status: 400 }
      );
    }

    const existing = await prisma.materialAllocation.findUnique({
      where: { id: allocId },
      include: {
        project: { select: { id: true, managerId: true } },
        material: { select: { id: true, stockCount: true, unit: true } },
      },
    });

    if (!existing) {
      return NextResponse.json({ error: "Allocation not found." }, { status: 404 });
    }

    if (role === Role.PROJECT_MANAGER && existing.project.managerId !== userId) {
      return NextResponse.json(
        { error: "Access denied. You can only edit allocations for projects you manage." },
        { status: 403 }
      );
    }

    if (newQty < existing.consumedQty) {
      return NextResponse.json(
        {
          error: `Allocated quantity cannot be less than already consumed quantity (${existing.consumedQty} ${existing.material.unit}).`,
        },
        { status: 400 }
      );
    }

    const delta = Number((newQty - existing.allocatedQty).toFixed(4));
    if (delta > 0 && existing.material.stockCount < delta) {
      return NextResponse.json(
        {
          error: `Insufficient unallocated global stock. Need ${delta} more ${existing.material.unit}, available: ${existing.material.stockCount} ${existing.material.unit}.`,
        },
        { status: 400 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.materialAllocation.update({
        where: { id: allocId },
        data: { allocatedQty: newQty },
      });

      if (delta !== 0) {
        await tx.material.update({
          where: { id: existing.materialId },
          data: { stockCount: { increment: -delta } },
        });
        await tx.materialLog.create({
          data: {
            materialId: existing.materialId,
            quantity: -delta,
            actionType: delta > 0 ? "STOCK_OUT" : "STOCK_IN",
            referenceId: `ALLOCATION_EDIT_${existing.projectId}`,
          },
        });
      }
    });

    const updated = await prisma.materialAllocation.findUnique({
      where: { id: allocId },
      include: {
        project: { select: { id: true, name: true, code: true } },
      },
    });

    return NextResponse.json({ allocation: updated });
  } catch (error: any) {
    console.error("PATCH /api/materials/allocations/[allocId] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/materials/allocations/[allocId] - Remove project allocation (returns stock to global pool if unused)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ allocId: string }> }
) {
  try {
    const auth = await verifyApiAuth(ALLOC_ROLES);
    if (!auth.authorized) return auth.response;

    const { allocId } = await params;
    const { role, userId } = auth.session;

    const existing = await prisma.materialAllocation.findUnique({
      where: { id: allocId },
      include: {
        project: { select: { id: true, managerId: true } },
        material: { select: { id: true, unit: true } },
      },
    });

    if (!existing) {
      return NextResponse.json({ error: "Allocation not found." }, { status: 404 });
    }

    if (!isExecutive(role as Role) && existing.project.managerId !== userId) {
      return NextResponse.json(
        { error: "Access denied. You can only remove allocations for projects you manage." },
        { status: 403 }
      );
    }

    if (existing.consumedQty > 0) {
      return NextResponse.json(
        {
          error: `Cannot remove this allocation because ${existing.consumedQty} ${existing.material.unit} have already been consumed. Reduce allocated quantity instead.`,
        },
        { status: 400 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.materialAllocation.delete({ where: { id: allocId } });
      await tx.material.update({
        where: { id: existing.materialId },
        data: { stockCount: { increment: existing.allocatedQty } },
      });
      await tx.materialLog.create({
        data: {
          materialId: existing.materialId,
          quantity: existing.allocatedQty,
          actionType: "STOCK_IN",
          referenceId: `ALLOCATION_REMOVED_${existing.projectId}`,
        },
      });
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/materials/allocations/[allocId] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
