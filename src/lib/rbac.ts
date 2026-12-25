import { Role } from "@prisma/client";

/**
 * Centralized Role-Based Access Control (RBAC) configuration.
 *
 * Executive roles (GM, DGM, VP of Construction) share company-wide dashboard
 * visibility as well as approve & edit permissions today. Because each role has
 * its own entry in `ROLE_PERMISSIONS`, permissions can be separated later
 * without hunting through individual pages or API routes.
 */
export interface RolePermissionSet {
  /** Can view company-wide /dashboard and GET /api/dashboard/overview */
  canViewCompanyDashboard: boolean;
  /** Exempt from per-project assignment checks */
  canViewAllProjects: boolean;
  /** Can approve workflow items (work orders, change orders, inspections, vouchers, reports) */
  canApprove: boolean;
  /** Can edit project records and settings */
  canEdit: boolean;
  /** Can view executive-only visitor logs */
  canViewVisitors: boolean;
  /** Maximum document confidentiality tier visible (1 = Head Office, 2 = PM+, 3 = Shared) */
  maxConfidentialityLevel: 1 | 2 | 3;
}

export const EXECUTIVE_OVERSIGHT_ROLES: readonly Role[] = [
  Role.GENERAL_MANAGER,
  Role.DEPUTY_GENERAL_MANAGER,
  Role.VP_OF_CONSTRUCTION,
];

const SHARED_EXEC_PERMISSIONS: RolePermissionSet = {
  canViewCompanyDashboard: true,
  canViewAllProjects: true,
  canApprove: true,
  canEdit: true,
  canViewVisitors: true,
  maxConfidentialityLevel: 1,
};

export const ROLE_PERMISSIONS: Record<Role, RolePermissionSet> = {
  [Role.GENERAL_MANAGER]: { ...SHARED_EXEC_PERMISSIONS },
  [Role.DEPUTY_GENERAL_MANAGER]: { ...SHARED_EXEC_PERMISSIONS },
  [Role.VP_OF_CONSTRUCTION]: { ...SHARED_EXEC_PERMISSIONS },
  // Head Office divisions (project-scoped by DB assignment; can view L2/L3 documents)
  [Role.CONSTRUCTION_DEPARTMENT_HEAD]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: true,
    canViewVisitors: false,
    maxConfidentialityLevel: 2,
  },
  [Role.PROJECT_COORDINATION]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 2,
  },
  [Role.PLANNING_MONITORING_DIVISION]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 2,
  },
  [Role.CONTRACT_ADMINISTRATION_HEAD]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: true,
    canViewVisitors: false,
    maxConfidentialityLevel: 2,
  },
  [Role.SYSTEM_ADMIN]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 3,
  },
  [Role.PROJECT_MANAGER]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: true,
    canEdit: true,
    canViewVisitors: false,
    maxConfidentialityLevel: 2,
  },
  // Project Office roles
  [Role.PROJECT_OFFICE_HEAD]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: true,
    canViewVisitors: false,
    maxConfidentialityLevel: 2,
  },
  [Role.PROJECT_CONSTRUCTION_HEAD]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: true,
    canViewVisitors: false,
    maxConfidentialityLevel: 2,
  },
  [Role.CONSTRUCTION_ENGINEER]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: true,
    canViewVisitors: false,
    maxConfidentialityLevel: 3,
  },
  [Role.OFFICE_ENGINEER]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 3,
  },
  [Role.SITE_ENGINEER]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 3,
  },
  [Role.FOREMAN]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 3,
  },
  [Role.DATA_COLLECTOR]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 3,
  },
  [Role.DATA_ENCODER]: {
    canViewCompanyDashboard: false,
    canViewAllProjects: false,
    canApprove: false,
    canEdit: false,
    canViewVisitors: false,
    maxConfidentialityLevel: 3,
  },
};

export function getRolePermissions(role: string): RolePermissionSet {
  return (
    ROLE_PERMISSIONS[role as Role] ?? {
      canViewCompanyDashboard: false,
      canViewAllProjects: false,
      canApprove: false,
      canEdit: false,
      canViewVisitors: false,
      maxConfidentialityLevel: 3,
    }
  );
}

export function isExecutiveOversightRole(role: string): boolean {
  return getRolePermissions(role).canViewCompanyDashboard;
}

export function canRoleApprove(role: string): boolean {
  return getRolePermissions(role).canApprove;
}

export function canRoleEdit(role: string): boolean {
  return getRolePermissions(role).canEdit;
}

/**
 * Resolves the post-login landing URL strictly from role and DB project assignments:
 * - Executive roles (GM, DGM, VP): `/dashboard`
 * - Non-executive roles:
 *   - 1 assigned project -> `/projects/[projectId]/dashboard`
 *   - 0 or 2+ assigned projects -> `/my-projects` (switcher or clean empty state)
 */
export function resolveLandingPath(
  role: string,
  assignedProjectIds: string[]
): string {
  if (isExecutiveOversightRole(role)) {
    return "/dashboard";
  }
  if (assignedProjectIds.length === 1) {
    return `/projects/${assignedProjectIds[0]}/dashboard`;
  }
  return "/my-projects";
}
