import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth-utils";
import { verifyApiAuth } from "@/lib/auth-server";
import { Role } from "@prisma/client";

// PUT /api/admin/users/[id] - Update user profile, role, and project assignments (Admin only)
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth([Role.SYSTEM_ADMIN]);
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const body = await req.json();
    const { email, password, firstName, lastName, role, phone, isActive, assignedProjectIds } = body;

    // Check if target user exists
    const user = await prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    // Verify email uniqueness if email is changed
    if (email && email !== user.email) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        return NextResponse.json({ error: "Email is already taken." }, { status: 400 });
      }
    }

    // Prepare update data
    const updateData: any = {};
    if (email) updateData.email = email;
    if (firstName) updateData.firstName = firstName;
    if (lastName) updateData.lastName = lastName;
    if (phone !== undefined) updateData.phone = phone || null;
    if (isActive !== undefined) updateData.isActive = !!isActive;
    if (role) {
      if (!Object.values(Role).includes(role as Role)) {
        return NextResponse.json({ error: "Invalid role selected." }, { status: 400 });
      }
      updateData.role = role as Role;
    }
    if (password) {
      updateData.passwordHash = await hashPassword(password);
    }

    const updatedUser = await prisma.$transaction(async (tx) => {
      // 1. Perform base user update
      const updated = await tx.user.update({
        where: { id },
        data: updateData,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          phone: true,
          isActive: true,
          createdAt: true,
        },
      });

      // 2. Perform project assignments update if provided
      if (assignedProjectIds && Array.isArray(assignedProjectIds)) {
        const finalRole = role || user.role;

        // If user is a Project Manager: update managed projects managerId
        if (finalRole === Role.PROJECT_MANAGER) {
          // Unset other projects where this user was manager (since a project needs a PM, but we unset this manager if not in the new list)
          // Set manager to the System Admin or PM by default, or just disconnect (set managerId to any fallback or set it to nullable if schema permits.
          // Wait, managerId in Project is not nullable (managerId String), so we cannot unset it unless we reassign.
          // Let's connect the projects in the list to this manager
          for (const projId of assignedProjectIds) {
            await tx.project.update({
              where: { id: projId },
              data: { managerId: id }
            });
          }
        } 
        
        // If user is a head office division or project office / engineer role, update siteProjects relation
        const usesSiteProjects =
          finalRole !== Role.PROJECT_MANAGER &&
          finalRole !== Role.GENERAL_MANAGER &&
          finalRole !== Role.DEPUTY_GENERAL_MANAGER &&
          finalRole !== Role.VP_OF_CONSTRUCTION &&
          finalRole !== Role.SYSTEM_ADMIN;

        if (usesSiteProjects) {
          await tx.user.update({
            where: { id },
            data: {
              siteProjects: {
                set: assignedProjectIds.map((pId) => ({ id: pId })),
              },
            },
          });
        }
      }

      // Fetch fresh profile with projects loaded
      const freshUser = await tx.user.findUnique({
        where: { id },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          phone: true,
          isActive: true,
          createdAt: true,
          managedProjects: { select: { id: true, name: true, code: true } },
          siteProjects: { select: { id: true, name: true, code: true } },
        },
      });

      return freshUser;
    });

    return NextResponse.json({ user: updatedUser });
  } catch (error: any) {
    console.error("PUT /api/admin/users/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE /api/admin/users/[id] - Permanently remove a user (Admin only)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyApiAuth([Role.SYSTEM_ADMIN]);
    if (!auth.authorized) return auth.response;

    const { id } = await params;

    if (id === auth.session.userId) {
      return NextResponse.json(
        { error: "You cannot remove your own currently signed-in admin account." },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        firstName: true,
        lastName: true,
      },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    // Use individual count() queries (TiDB Cloud Serverless friendly)
    const [
      managedProjects,
      createdTasks,
      reportsSubmitted,
      changeOrdersCreated,
      summaryReports,
      projectNotes,
      visitorLogsLogged,
      inspectionsLed,
      withdrawalVouchersReq,
      procurementRequests,
    ] = await Promise.all([
      prisma.project.count({ where: { managerId: id } }),
      prisma.task.count({ where: { creatorId: id } }),
      prisma.dailyReport.count({ where: { submitterId: id } }),
      prisma.changeOrder.count({ where: { requesterId: id } }),
      prisma.summaryReport.count({ where: { compilerId: id } }),
      prisma.projectNote.count({ where: { authorId: id } }),
      prisma.visitorLog.count({ where: { loggedById: id } }),
      prisma.inspectionRecord.count({ where: { conductedById: id } }),
      prisma.withdrawalVoucher.count({ where: { requestedById: id } }),
      prisma.procurementRequest.count({ where: { requestedById: id } }),
    ]);

    const blockers: string[] = [];
    if (managedProjects > 0) blockers.push(`${managedProjects} managed project(s)`);
    if (createdTasks > 0) blockers.push(`${createdTasks} created work order(s)`);
    if (reportsSubmitted > 0) blockers.push(`${reportsSubmitted} daily report(s)`);
    if (changeOrdersCreated > 0) blockers.push(`${changeOrdersCreated} change order(s)`);
    if (summaryReports > 0) blockers.push(`${summaryReports} summary report(s)`);
    if (projectNotes > 0) blockers.push(`${projectNotes} project note(s)`);
    if (visitorLogsLogged > 0) blockers.push(`${visitorLogsLogged} visitor log(s)`);
    if (inspectionsLed > 0) blockers.push(`${inspectionsLed} inspection record(s)`);
    if (withdrawalVouchersReq > 0) blockers.push(`${withdrawalVouchersReq} withdrawal voucher(s)`);
    if (procurementRequests > 0) blockers.push(`${procurementRequests} procurement request(s)`);

    if (blockers.length > 0) {
      return NextResponse.json(
        {
          error: `Cannot remove ${user.firstName} ${user.lastName} because they are linked to historical records: ${blockers.join(", ")}. Reassign those records or deactivate the account instead.`,
        },
        { status: 409 }
      );
    }

    // Clear nullable references, notifications, and M2M site project links sequentially
    // (avoid interactive $transaction with M2M set:[] on TiDB Cloud Serverless)
    await prisma.user.update({
      where: { id },
      data: { siteProjects: { set: [] } },
      select: { id: true },
    });
    await Promise.all([
      prisma.notification.deleteMany({ where: { userId: id } }),
      prisma.task.updateMany({ where: { assigneeId: id }, data: { assigneeId: null } }),
      prisma.changeOrder.updateMany({ where: { approverId: id }, data: { approverId: null } }),
      prisma.visitorLog.updateMany({ where: { escortedById: id }, data: { escortedById: null } }),
      prisma.withdrawalVoucher.updateMany({ where: { approverId: id }, data: { approverId: null } }),
      prisma.procurementRequest.updateMany({ where: { approverId: id }, data: { approverId: null } }),
    ]);

    await prisma.user.delete({ where: { id }, select: { id: true } });

    return NextResponse.json({ deleted: true, id });
  } catch (error: any) {
    console.error("DELETE /api/admin/users/[id] error:", error);
    if (error?.code === "P2003") {
      return NextResponse.json(
        {
          error:
            "Cannot remove this user because they are still referenced by existing database records. Deactivate the account instead.",
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    );
  }
}
