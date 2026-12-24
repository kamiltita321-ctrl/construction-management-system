import { getSession } from "./session";
import { redirect } from "next/navigation";
import { Role } from "@prisma/client";
import { prisma } from "./db";
import {
  EXECUTIVE_OVERSIGHT_ROLES,
  getRolePermissions,
  isExecutiveOversightRole,
  canRoleApprove,
  canRoleEdit,
  resolveLandingPath,
} from "./rbac";

export {
  getRolePermissions,
  isExecutiveOversightRole,
  canRoleApprove,
  canRoleEdit,
  resolveLandingPath,
};

/**
 * Guards Server Components and Layouts.
 * Redirects to /login if the user is not authenticated.
 * Redirects to /forbidden if the user does not have the required permissions.
 */
export async function requireAuth(allowedRoles?: Role[]) {
  const session = await getSession();

  if (!session) {
    redirect("/login");
  }

  if (allowedRoles && !allowedRoles.includes(session.role as Role)) {
    redirect("/forbidden");
  }

  return session;
}

/**
 * Guards API Routes.
 * Returns a JSON response with status 401 or 403 if the check fails.
 */
export async function verifyApiAuth(allowedRoles?: Role[]) {
  const session = await getSession();

  if (!session) {
    return {
      authorized: false as const,
      response: new Response(JSON.stringify({ error: "Unauthorized. Please log in." }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }

  if (allowedRoles && !allowedRoles.includes(session.role as Role)) {
    return {
      authorized: false as const,
      response: new Response(JSON.stringify({ error: "Forbidden. Insufficient permissions." }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }

  return {
    authorized: true as const,
    session,
  };
}

/**
 * Roles exempt from per-project isolation (cross-project executive oversight):
 * General Manager, Deputy General Manager, and VP of Construction ONLY.
 */
export const GLOBAL_PROJECT_ROLES: Role[] = [...EXECUTIVE_OVERSIGHT_ROLES];

/** Head Office leadership roles — full system access (includes SYSTEM_ADMIN) */
export const EXECUTIVE_ROLES: Role[] = [
  Role.SYSTEM_ADMIN,
  ...GLOBAL_PROJECT_ROLES,
];

export function hasGlobalProjectAccess(role: string): boolean {
  return getRolePermissions(role).canViewAllProjects;
}

/**
 * Queries the database for the projects explicitly assigned to `userId`
 * (via Project.managerId or Project.engineers relation).
 */
export async function getAssignedProjectsForUser(userId: string) {
  return prisma.project.findMany({
    where: {
      OR: [
        { managerId: userId },
        { engineers: { some: { id: userId } } },
      ],
    },
    select: {
      id: true,
      name: true,
      code: true,
      location: true,
      status: true,
      category: true,
      startDate: true,
      endDate: true,
      manager: {
        select: { firstName: true, lastName: true },
      },
    },
    orderBy: { updatedAt: "desc" },
  });
}

/**
 * Server helper returning the post-login landing path from live DB assignments.
 */
export async function getLandingPathForUser(userId: string, role: string): Promise<string> {
  if (isExecutiveOversightRole(role)) {
    return "/dashboard";
  }
  const assigned = await prisma.project.findMany({
    where: {
      OR: [
        { managerId: userId },
        { engineers: { some: { id: userId } } },
      ],
    },
    select: { id: true },
    take: 2,
  });
  return resolveLandingPath(role, assigned.map((p) => p.id));
}

/**
 * Returns a Prisma `where` clause that restricts Project queries to only projects
 * the user is explicitly assigned to in the database (unless GM, DGM, or VP).
 */
export function buildProjectScopeWhere(userId: string, role: string): Record<string, unknown> {
  if (hasGlobalProjectAccess(role)) {
    return {};
  }
  if (role === Role.PROJECT_MANAGER) {
    return { managerId: userId };
  }
  return {
    OR: [
      { managerId: userId },
      { engineers: { some: { id: userId } } },
    ],
  };
}

/**
 * Returns a Prisma `where` clause for child models that have a `project` relation.
 */
export function buildChildProjectScopeWhere(userId: string, role: string): Record<string, unknown> {
  if (hasGlobalProjectAccess(role)) {
    return {};
  }
  if (role === Role.PROJECT_MANAGER) {
    return { project: { managerId: userId } };
  }
  return {
    project: {
      OR: [
        { managerId: userId },
        { engineers: { some: { id: userId } } },
      ],
    },
  };
}

/**
 * Checks in the database whether the given user is explicitly assigned to `projectId`
 * (or holds a global oversight role: GM, DGM, VP of Construction).
 */
export async function canUserAccessProject(
  userId: string,
  role: string,
  projectId: string
): Promise<boolean> {
  if (hasGlobalProjectAccess(role)) {
    return true;
  }
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [
        { managerId: userId },
        { engineers: { some: { id: userId } } },
      ],
    },
    select: { id: true },
  });
  return !!project;
}

/**
 * API helper that checks project isolation and returns a 403 Response if denied.
 */
export async function requireProjectAccess(userId: string, role: string, projectId: string) {
  const allowed = await canUserAccessProject(userId, role, projectId);
  if (!allowed) {
    return {
      allowed: false as const,
      response: new Response(
        JSON.stringify({ error: "Forbidden. You are not assigned to this project." }),
        {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }
      ),
    };
  }
  return { allowed: true as const };
}

/** All field/office roles that are project-scoped (non-executive) */
export const FIELD_ROLES: Role[] = [
  Role.PROJECT_MANAGER,
  Role.CONSTRUCTION_ENGINEER,
  Role.OFFICE_ENGINEER,
  Role.SITE_ENGINEER,
];

/** Roles that can initiate and QC Work Orders */
export const WORK_ORDER_ROLES: Role[] = [
  ...EXECUTIVE_ROLES,
  Role.PROJECT_MANAGER,
  Role.CONSTRUCTION_ENGINEER,
];

/** Roles that can approve Change Orders */
export const CO_APPROVAL_ROLES: Role[] = [...EXECUTIVE_ROLES];

/** Roles that can create Change Order requests */
export const CO_REQUEST_ROLES: Role[] = [...EXECUTIVE_ROLES, Role.PROJECT_MANAGER];

/** Roles that can log Visitor entries */
export const VISITOR_LOG_ROLES: Role[] = [...EXECUTIVE_ROLES];

/** Roles that can create Inspection requests */
export const INSPECTION_CREATE_ROLES: Role[] = [
  ...EXECUTIVE_ROLES,
  Role.PROJECT_MANAGER,
  Role.CONSTRUCTION_ENGINEER,
];

/** Roles that can encode final Inspection results */
export const INSPECTION_RESULT_ROLES: Role[] = [
  ...EXECUTIVE_ROLES,
  Role.PROJECT_MANAGER,
  Role.OFFICE_ENGINEER,
  Role.SITE_ENGINEER,
];

export function isExecutive(role: Role): boolean {
  return EXECUTIVE_ROLES.includes(role);
}

export function isHeadOffice(role: string): boolean {
  return EXECUTIVE_ROLES.includes(role as Role);
}
