import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyApiAuth, hasGlobalProjectAccess } from "@/lib/auth-server";

// GET /api/company - Fetch the organization's Company record (authenticated users)
export async function GET() {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    const company = await prisma.company.findFirst({
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({ company });
  } catch (error) {
    console.error("GET /api/company error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PUT /api/company - Create or update the organization's Company record (GM, DGM, VP only)
export async function PUT(req: NextRequest) {
  try {
    const auth = await verifyApiAuth();
    if (!auth.authorized) return auth.response;

    if (!hasGlobalProjectAccess(auth.session.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only executive roles (GM, DGM, VP) can update company settings." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const logoUrl = typeof body?.logoUrl === "string" ? body.logoUrl.trim() || null : null;
    const address = typeof body?.address === "string" ? body.address.trim() || null : null;
    const confidentialityNote =
      typeof body?.confidentialityNote === "string"
        ? body.confidentialityNote.trim() || null
        : null;

    if (!name) {
      return NextResponse.json({ error: "Company name is required." }, { status: 400 });
    }

    if (logoUrl && !/^(https?:\/\/|\/)/i.test(logoUrl)) {
      return NextResponse.json(
        { error: "Logo URL must be a valid http(s) URL or a relative path starting with '/'." },
        { status: 400 }
      );
    }

    const existing = await prisma.company.findFirst({
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    const company = existing
      ? await prisma.company.update({
          where: { id: existing.id },
          data: { name, logoUrl, address, confidentialityNote },
        })
      : await prisma.company.create({
          data: { name, logoUrl, address, confidentialityNote },
        });

    return NextResponse.json({ company });
  } catch (error) {
    console.error("PUT /api/company error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
