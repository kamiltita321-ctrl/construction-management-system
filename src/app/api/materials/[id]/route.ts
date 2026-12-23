import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth } from "@/lib/auth-server";
import { Role } from "@prisma/client";

const MASTER_INVENTORY_ADMIN_ROLES: Role[] = [
  Role.SYSTEM_ADMIN,
  Role.GENERAL_MANAGER,
  Role.DEPUTY_GENERAL_MANAGER,
  Role.VP_OF_CONSTRUCTION,
];

// PATCH /api/materials/[id] - Edit material metadata and/or adjust stock count
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth(MASTER_INVENTORY_ADMIN_ROLES);
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const body = await req.json();
    const { name, unit, minStock, stockCount } = body;

    const existing = await prisma.material.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Material not found." }, { status: 404 });
    }

    const updateData: Record<string, unknown> = {};

    if (name !== undefined) {
      const trimmedName = String(name).trim();
      if (!trimmedName) {
        return NextResponse.json({ error: "Material name cannot be empty." }, { status: 400 });
      }
      if (trimmedName !== existing.name) {
        const dup = await prisma.material.findUnique({ where: { name: trimmedName } });
        if (dup) {
          return NextResponse.json({ error: "Another material with this name already exists." }, { status: 400 });
        }
      }
      updateData.name = trimmedName;
    }

    if (unit !== undefined) {
      const trimmedUnit = String(unit).trim();
      if (!trimmedUnit) {
        return NextResponse.json({ error: "Unit cannot be empty." }, { status: 400 });
      }
      updateData.unit = trimmedUnit;
    }

    if (minStock !== undefined) {
      const parsedMin = Number(minStock);
      if (!Number.isFinite(parsedMin) || parsedMin < 0) {
        return NextResponse.json({ error: "Min safety level must be 0 or greater." }, { status: 400 });
      }
      updateData.minStock = parsedMin;
    }

    let stockDelta = 0;
    if (stockCount !== undefined) {
      const parsedStock = Number(stockCount);
      if (!Number.isFinite(parsedStock) || parsedStock < 0) {
        return NextResponse.json({ error: "Stock count must be 0 or greater." }, { status: 400 });
      }
      stockDelta = Number((parsedStock - existing.stockCount).toFixed(4));
      updateData.stockCount = parsedStock;
    }

    await prisma.$transaction(async (tx) => {
      await tx.material.update({
        where: { id },
        data: updateData,
      });

      if (stockDelta !== 0) {
        await tx.materialLog.create({
          data: {
            materialId: id,
            quantity: stockDelta,
            actionType: stockDelta > 0 ? "STOCK_IN" : "STOCK_OUT",
            referenceId: "MANUAL_STOCK_EDIT",
          },
        });
      }
    });

    const material = await prisma.material.findUnique({
      where: { id },
      include: {
        allocations: {
          include: { project: { select: { id: true, name: true, code: true } } },
        },
        logs: {
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    });

    return NextResponse.json({ material });
  } catch (error: any) {
    console.error("PATCH /api/materials/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/materials/[id] - Remove a material from Master Inventory (if not allocated or withdrawn)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth(MASTER_INVENTORY_ADMIN_ROLES);
    if (!auth.authorized) return auth.response;

    const { id } = await params;

    const existing = await prisma.material.findUnique({
      where: { id },
      include: {
        _count: {
          select: { allocations: true, withdrawals: true },
        },
      },
    });

    if (!existing) {
      return NextResponse.json({ error: "Material not found." }, { status: 404 });
    }

    if (existing._count.allocations > 0) {
      return NextResponse.json(
        { error: "Cannot remove this material because it is allocated to one or more projects." },
        { status: 400 }
      );
    }

    if (existing._count.withdrawals > 0) {
      return NextResponse.json(
        { error: "Cannot remove this material because it has withdrawal voucher history." },
        { status: 400 }
      );
    }

    await prisma.material.delete({ where: { id } });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/materials/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
