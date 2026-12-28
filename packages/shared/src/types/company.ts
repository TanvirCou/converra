/**
 * Company status enumeration
 */
export type CompanyStatus = "active" | "suspended" | "deleted";

/**
 * Company member role enumeration
 */
export type CompanyMemberRole = "owner" | "admin" | "moderator" | "member";

/** Roles that can be given to somebody, highest first. */
export type AssignableRole = Exclude<CompanyMemberRole, "owner">;
export const ASSIGNABLE_ROLES = ["admin", "moderator", "member"] as const;

/** Who stands above whom in a workspace. */
export const ROLE_RANK: Record<CompanyMemberRole, number> = {
  owner: 4,
  admin: 3,
  moderator: 2,
  member: 1,
};

/** Owners and admins: those who set the workspace up. */
export const isAdminRole = (role: CompanyMemberRole) =>
  ROLE_RANK[role] >= ROLE_RANK.admin;

/** Effective workspace capabilities for a company member. */
export interface MemberPermissions {
  can_view_all_chats: boolean;
  can_send_messages: boolean;
  can_send_bulk_messages: boolean;
  can_assign_contacts: boolean;
  can_manage_team: boolean;
  can_invite: boolean;
  can_manage_connections: boolean;
  can_view_dashboard: boolean;
  can_view_audit: boolean;
  can_export: boolean;
  can_delete: boolean;
  /** Opens the Sales module. Follows from the views below, never granted. */
  can_view_sales: boolean;
  /** The overview page, and the sales cards of the dashboard. */
  can_view_sales_overview: boolean;
  can_view_customers: boolean;
  can_add_customers: boolean;
  can_edit_customers: boolean;
  can_delete_customers: boolean;
  can_view_orders: boolean;
  can_add_orders: boolean;
  can_edit_orders: boolean;
  can_cancel_orders: boolean;
  /** Riders and couriers. */
  can_deliver_orders: boolean;
  can_delete_orders: boolean;
  can_view_products: boolean;
  can_add_products: boolean;
  can_edit_products: boolean;
  can_change_stock: boolean;
  can_delete_products: boolean;
  /** The payments page and every sales total. */
  can_view_revenue: boolean;
  can_take_payments: boolean;
  can_void_payments: boolean;
  can_import_sales: boolean;
}

/** Canonical role defaults used when resolving workspace access. */
export const ROLE_PERMISSION_PRESETS: Record<
  CompanyMemberRole,
  MemberPermissions
> = {
  owner: {
    can_view_all_chats: true,
    can_send_messages: true,
    can_send_bulk_messages: true,
    can_assign_contacts: true,
    can_manage_team: true,
    can_invite: true,
    can_manage_connections: true,
    can_view_dashboard: true,
    can_view_audit: true,
    can_export: true,
    can_delete: true,
    can_view_sales: true,
    can_view_sales_overview: true,
    can_view_customers: true,
    can_add_customers: true,
    can_edit_customers: true,
    can_delete_customers: true,
    can_view_orders: true,
    can_add_orders: true,
    can_edit_orders: true,
    can_cancel_orders: true,
    can_deliver_orders: true,
    can_delete_orders: true,
    can_view_products: true,
    can_add_products: true,
    can_edit_products: true,
    can_change_stock: true,
    can_delete_products: true,
    can_view_revenue: true,
    can_take_payments: true,
    can_void_payments: true,
    can_import_sales: true,
  },
  admin: {
    can_view_all_chats: true,
    can_send_messages: true,
    can_send_bulk_messages: true,
    can_assign_contacts: true,
    can_manage_team: true,
    can_invite: true,
    can_manage_connections: true,
    can_view_dashboard: true,
    can_view_audit: true,
    can_export: true,
    can_delete: true,
    can_view_sales: true,
    can_view_sales_overview: true,
    can_view_customers: true,
    can_add_customers: true,
    can_edit_customers: true,
    can_delete_customers: true,
    can_view_orders: true,
    can_add_orders: true,
    can_edit_orders: true,
    can_cancel_orders: true,
    can_deliver_orders: true,
    can_delete_orders: true,
    can_view_products: true,
    can_add_products: true,
    can_edit_products: true,
    can_change_stock: true,
    can_delete_products: true,
    can_view_revenue: true,
    can_take_payments: true,
    can_void_payments: true,
    can_import_sales: true,
  },
  // Runs the daily work. What cannot be undone, what reaches outside the
  // workspace, its setup and its totals stay with admins.
  moderator: {
    can_view_all_chats: true,
    can_send_messages: true,
    can_send_bulk_messages: true,
    can_assign_contacts: true,
    can_manage_team: false,
    can_invite: false,
    can_manage_connections: false,
    can_view_dashboard: true,
    can_view_audit: false,
    can_export: false,
    can_delete: false,
    can_view_sales: true,
    can_view_sales_overview: true,
    can_view_customers: true,
    can_add_customers: true,
    can_edit_customers: true,
    can_delete_customers: false,
    can_view_orders: true,
    can_add_orders: true,
    can_edit_orders: true,
    can_cancel_orders: true,
    can_deliver_orders: true,
    can_delete_orders: false,
    can_view_products: true,
    can_add_products: true,
    can_edit_products: true,
    can_change_stock: true,
    can_delete_products: false,
    can_view_revenue: false,
    can_take_payments: true,
    can_void_payments: false,
    can_import_sales: false,
  },
  // Answers chats and takes orders; changes to them are for a moderator.
  member: {
    can_view_all_chats: true,
    can_send_messages: true,
    can_send_bulk_messages: false,
    can_assign_contacts: true,
    can_manage_team: false,
    can_invite: false,
    can_manage_connections: false,
    can_view_dashboard: false,
    can_view_audit: false,
    can_export: false,
    can_delete: false,
    can_view_sales: true,
    can_view_sales_overview: false,
    can_view_customers: true,
    can_add_customers: true,
    can_edit_customers: false,
    can_delete_customers: false,
    can_view_orders: true,
    can_add_orders: true,
    can_edit_orders: false,
    can_cancel_orders: false,
    can_deliver_orders: false,
    can_delete_orders: false,
    can_view_products: true,
    can_add_products: false,
    can_edit_products: false,
    can_change_stock: false,
    can_delete_products: false,
    can_view_revenue: false,
    can_take_payments: false,
    can_void_payments: false,
    can_import_sales: false,
  },
};

/** What an owner may grant: everything but the permission that follows. */
export type GrantablePermission = Exclude<
  keyof MemberPermissions,
  "can_view_sales"
>;
export const GRANTABLE_PERMISSIONS = Object.keys(
  ROLE_PERMISSION_PRESETS.member,
).filter((key) => key !== "can_view_sales") as GrantablePermission[];

/** What each sales permission of before the split allowed, still stored. */
const FORMER_PERMISSIONS: Record<string, GrantablePermission[]> = {
  can_view_sales: [
    "can_view_customers",
    "can_view_orders",
    "can_view_products",
  ],
  can_manage_businesses: ["can_add_customers", "can_edit_customers"],
  can_manage_orders: [
    "can_add_orders",
    "can_edit_orders",
    "can_cancel_orders",
    "can_deliver_orders",
    "can_take_payments",
  ],
  can_manage_products: [
    "can_add_products",
    "can_edit_products",
    "can_change_stock",
  ],
  can_delete_sales: [
    "can_delete_customers",
    "can_delete_orders",
    "can_delete_products",
    "can_void_payments",
  ],
};

/** A member's access: their role's, changed by their own stored overrides. */
export function resolvePermissions(
  role: CompanyMemberRole,
  overrides: Record<string, boolean | undefined> = {},
): MemberPermissions {
  const resolved = { ...ROLE_PERMISSION_PRESETS[role] };
  // An owner cannot be weakened by overrides.
  if (role === "owner") return resolved;
  for (const [former, keys] of Object.entries(FORMER_PERMISSIONS)) {
    const value = overrides[former];
    if (typeof value === "boolean")
      for (const key of keys) resolved[key] = value;
  }
  for (const key of GRANTABLE_PERMISSIONS) {
    const value = overrides[key];
    if (typeof value === "boolean") resolved[key] = value;
  }
  // It shows orders, so it goes with them.
  if (!resolved.can_view_orders) resolved.can_view_sales_overview = false;
  resolved.can_view_sales =
    resolved.can_view_customers ||
    resolved.can_view_orders ||
    resolved.can_view_products;
  return resolved;
}

/**
 * Base company entity for API responses
 *
 * Used in frontend API responses. For database entities, see API-specific types.
 */
export interface Company {
  id: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  status: CompanyStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Company with the current user's role attached
 *
 * Returned by getUserCompanies and similar endpoints
 */
export interface CompanyWithRole extends Company {
  role: CompanyMemberRole;
  permissions: MemberPermissions;
}

/**
 * Company member entity with user details
 */
export interface CompanyMember {
  id: string;
  userId: string;
  companyId: string;
  role: CompanyMemberRole;
  joinedAt: string;
  /** User ID who invited this member (null for owner) */
  invitedBy: string | null;
  /** User's name (from joined user data) */
  name?: string;
  /** User's email (from joined user data) */
  email: string;
  /** Explicit per-member overrides stored in the company membership. */
  permissions?: Partial<MemberPermissions>;
  /** Role defaults merged with explicit overrides. */
  effectivePermissions?: MemberPermissions;
}

/**
 * Invitation entity for pending invitations
 */
export interface CompanyInvitation {
  id: string;
  companyId: string;
  email: string;
  role: Exclude<CompanyMemberRole, "owner">;
  /** Explicit access overrides applied when the invitation is accepted. */
  permissions?: Partial<MemberPermissions>;
  /** Role defaults merged with the invitation's explicit overrides. */
  effectivePermissions?: MemberPermissions;
  token: string;
  invitedBy: string;
  inviterName?: string | null;
  inviterEmail?: string;
  deliveryState?: "delivered" | "pending";
  expiresAt: string;
  createdAt: string;
}

/**
 * Input for creating a new company
 */
export interface CreateCompanyInput {
  name: string;
  description?: string;
  logoDataUrl?: string;
}

/**
 * Input for updating a company
 */
export interface UpdateCompanyInput {
  name?: string;
  description?: string;
  /** Processed data URL replaces the logo; null removes the current logo. */
  logoDataUrl?: string | null;
  status?: Exclude<CompanyStatus, "deleted">;
}

/**
 * Input for inviting a member to a company
 */
export interface InviteMemberInput {
  email: string;
  role?: Exclude<CompanyMemberRole, "owner">;
  /** Owner-selected overrides; omitted or empty means role defaults. */
  permissions?: Partial<MemberPermissions>;
}
