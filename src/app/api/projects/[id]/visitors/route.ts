import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess } from "@/lib/auth-server";
import { Role } from "@prisma/client";

// GET /api/projects/[id]/visitors - GM, DGM, VP exclusively
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;
    const { id } = await params;
    const { role } = auth.session;

    if (!hasGlobalProjectAccess(role)) {
      return NextResponse.json(
        { error: "Access denied. Only GM, DGM, and VP of Construction can view visitor logs." },
        { status: 403 }
      );
    }

    const visitors = await prisma.visitorLog.findMany({
      where: { projectId: id },
      include: {
        escortedBy: { select: { firstName: true, lastName: true } },
        loggedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { visitDatetime: "desc" },
    });

    return NextResponse.json({ visitors });
  } catch (error: any) {
    console.error("GET /api/projects/[id]/visitors error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST /api/projects/[id]/visitors - Head Office only (GM, DGM, VP, Admin)
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const { userId, role } = auth.session;

    // Visitors tab: GM, DGM, VP exclusively (spec §1)
    if (!hasGlobalProjectAccess(role)) {
      return NextResponse.json(
        { error: "Access denied. Only GM, DGM, and VP of Construction can log visitors." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { visitorName, organization, purpose, visitDatetime, badgeNumber, remarks, escortedById } = body;

    if (!visitorName || !purpose || !visitDatetime) {
      return NextResponse.json(
        { error: "Missing required fields: visitorName, purpose, visitDatetime" },
        { status: 400 }
      );
    }

    const visitor = await prisma.visitorLog.create({
      data: {
        visitorName,
        organization,
        purpose,
        visitDatetime: new Date(visitDatetime),
        badgeNumber,
        remarks,
        escortedById: escortedById || null,
        projectId: id,
        loggedById: userId,
      },
      include: {
        escortedBy: { select: { firstName: true, lastName: true } },
        loggedBy: { select: { firstName: true, lastName: true } },
      },
    });

    return NextResponse.json({ visitor }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/projects/[id]/visitors error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
