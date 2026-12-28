import { db } from "@converra/database";
import {
  type MemberPermissions,
  ROLE_PERMISSION_PRESETS,
} from "@converra/shared";
import { NotFoundError, ForbiddenError } from "../lib/errors.js";
import { invalidateCompanyMembership } from "./company-membership.service.js";
import { getEffectivePermissions } from "./effective-permissions.js";

export { getEffectivePermissions } from "./effective-permissions.js";

/**
 * Feature-based permissions
 * These granular permissions control specific actions within the application
 */
export const PERMISSIONS = {
  // Chat & Messaging
  CAN_VIEW_ALL_CHATS: "can_view_all_chats",
  CAN_SEND_MESSAGES: "can_send_messages",
  CAN_SEND_BULK_MESSAGES: "can_send_bulk_messages",

  // Contact Management
  CAN_ASSIGN_CONTACTS: "can_assign_contacts",

  // Team Management
  CAN_MANAGE_TEAM: "can_manage_team",
  CAN_INVITE: "can_invite",

  // Workspace administration
  CAN_MANAGE_CONNECTIONS: "can_manage_connections",
  CAN_VIEW_DASHBOARD: "can_view_dashboard",
  CAN_VIEW_AUDIT: "can_view_audit",

  // Data Management
  CAN_EXPORT: "can_export",
  CAN_DELETE: "can_delete",

  // Sales
  CAN_VIEW_SALES_OVERVIEW: "can_view_sales_overview",
  CAN_VIEW_CUSTOMERS: "can_view_customers",
  CAN_ADD_CUSTOMERS: "can_add_customers",
  CAN_EDIT_CUSTOMERS: "can_edit_customers",
  CAN_DELETE_CUSTOMERS: "can_delete_customers",
  CAN_VIEW_ORDERS: "can_view_orders",
  CAN_ADD_ORDERS: "can_add_orders",
  CAN_EDIT_ORDERS: "can_edit_orders",
  CAN_CANCEL_ORDERS: "can_cancel_orders",
  CAN_DELIVER_ORDERS: "can_deliver_orders",
  CAN_DELETE_ORDERS: "can_delete_orders",
  CAN_VIEW_PRODUCTS: "can_view_products",
  CAN_ADD_PRODUCTS: "can_add_products",
  CAN_EDIT_PRODUCTS: "can_edit_products",
  CAN_CHANGE_STOCK: "can_change_stock",
  CAN_DELETE_PRODUCTS: "can_delete_products",
  CAN_VIEW_REVENUE: "can_view_revenue",
  CAN_TAKE_PAYMENTS: "can_take_payments",
  CAN_VOID_PAYMENTS: "can_void_payments",
  CAN_IMPORT_SALES: "can_import_sales",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export type { MemberPermissions } from "@converra/shared";

/**
 * Default permission presets for each role
 * Owner: All permissions
 * Admin: All permissions, subject to role hierarchy for team operations
 * Moderator: Daily messaging and sales work, without deletes or setup
 * Member (Agent): Messaging, and taking orders
 */
export const ROLE_PRESETS: Record<
  "owner" | "admin" | "moderator" | "member",
  MemberPermissions
> = ROLE_PERMISSION_PRESETS;

/**
 * Gets member data including role and permissions from database
 */
export async function getMemberWithPermissions(
  companyId: string,
  userId: string,
): Promise<{
  role: "owner" | "admin" | "moderator" | "member";
  permissions: MemberPermissions;
} | null> {
  const member = await db
    .selectFrom("company_members")
    .select(["role", "permissions"])
    .where("company_id", "=", companyId)
    .where("user_id", "=", userId)
    .executeTakeFirst();

  if (!member) {
    return null;
  }

  const role = member.role as "owner" | "admin" | "moderator" | "member";
  const customPermissions = (member.permissions ||
    {}) as Partial<MemberPermissions>;

  return {
    role,
    permissions: getEffectivePermissions(role, customPermissions),
  };
}

/**
 * Checks if a user has a specific permission
 */
export async function hasFeaturePermission(
  companyId: string,
  userId: string,
  permission: Permission,
): Promise<boolean> {
  const memberData = await getMemberWithPermissions(companyId, userId);

  if (!memberData) {
    return false;
  }

  return memberData.permissions[permission] === true;
}

/**
 * Checks if a user has all of the specified permissions
 */
export async function hasAllPermissions(
  companyId: string,
  userId: string,
  permissions: Permission[],
): Promise<boolean> {
  const memberData = await getMemberWithPermissions(companyId, userId);

  if (!memberData) {
    return false;
  }

  return permissions.every((p) => memberData.permissions[p] === true);
}

/**
 * Checks if a user has any of the specified permissions
 */
export async function hasAnyPermission(
  companyId: string,
  userId: string,
  permissions: Permission[],
): Promise<boolean> {
  const memberData = await getMemberWithPermissions(companyId, userId);

  if (!memberData) {
    return false;
  }

  return permissions.some((p) => memberData.permissions[p] === true);
}

/**
 * Updates custom permissions for a member
 * Only owner can update permissions
 * Owner's permissions cannot be changed
 */
export async function updateMemberPermissions(
  companyId: string,
  targetUserId: string,
  newPermissions: Partial<MemberPermissions>,
): Promise<MemberPermissions> {
  // First get the member's current role
  const member = await db
    .selectFrom("company_members")
    .select(["role", "permissions"])
    .where("company_id", "=", companyId)
    .where("user_id", "=", targetUserId)
    .executeTakeFirst();

  if (!member) {
    throw new NotFoundError("Member");
  }

  const role = member.role as "owner" | "admin" | "moderator" | "member";

  // Cannot change owner's permissions
  if (role === "owner") {
    throw new ForbiddenError("Cannot modify owner's permissions");
  }

  // Merge existing custom permissions with new ones
  const currentCustom = (member.permissions ||
    {}) as Partial<MemberPermissions>;
  const updatedPermissions = {
    ...currentCustom,
    ...newPermissions,
  };

  await db
    .updateTable("company_members")
    .set({ permissions: updatedPermissions })
    .where("company_id", "=", companyId)
    .where("user_id", "=", targetUserId)
    .execute();
  invalidateCompanyMembership(companyId);

  return getEffectivePermissions(role, updatedPermissions);
}

/**
 * Resets a member's permissions to their role defaults
 */
export async function resetMemberPermissions(
  companyId: string,
  targetUserId: string,
): Promise<MemberPermissions> {
  const member = await db
    .selectFrom("company_members")
    .select(["role"])
    .where("company_id", "=", companyId)
    .where("user_id", "=", targetUserId)
    .executeTakeFirst();

  if (!member) {
    throw new NotFoundError("Member");
  }

  const role = member.role as "owner" | "admin" | "moderator" | "member";

  // Clear custom permissions
  await db
    .updateTable("company_members")
    .set({ permissions: {} })
    .where("company_id", "=", companyId)
    .where("user_id", "=", targetUserId)
    .execute();
  invalidateCompanyMembership(companyId);

  return ROLE_PRESETS[role];
}

/**
 * Gets all available permissions with their descriptions
 */
export function getPermissionDescriptions(): Array<{
  key: Permission;
  name: string;
  description: string;
  category: string;
}> {
  return [
    {
      key: PERMISSIONS.CAN_VIEW_ALL_CHATS,
      name: "View All Chats",
      description: "Can see all conversations, not just assigned ones",
      category: "Chat & Messaging",
    },
    {
      key: PERMISSIONS.CAN_SEND_MESSAGES,
      name: "Send Messages",
      description: "Can send messages to contacts",
      category: "Chat & Messaging",
    },
    {
      key: PERMISSIONS.CAN_SEND_BULK_MESSAGES,
      name: "Send Broadcasts",
      description: "Can schedule bulk broadcast messages to many contacts",
      category: "Chat & Messaging",
    },
    {
      key: PERMISSIONS.CAN_ASSIGN_CONTACTS,
      name: "Assign Contacts",
      description: "Can assign contacts to team members",
      category: "Contact Management",
    },
    {
      key: PERMISSIONS.CAN_MANAGE_TEAM,
      name: "Manage Team",
      description: "Can manage team members, roles, and permissions",
      category: "Team Management",
    },
    {
      key: PERMISSIONS.CAN_INVITE,
      name: "Invite Members",
      description: "Can invite new members to the company",
      category: "Team Management",
    },
    {
      key: PERMISSIONS.CAN_MANAGE_CONNECTIONS,
      name: "Manage Connections",
      description:
        "Can add, reconnect, rename, and remove WhatsApp connections",
      category: "Workspace",
    },
    {
      key: PERMISSIONS.CAN_VIEW_DASHBOARD,
      name: "View Dashboard",
      description: "Can view workspace analytics and operational metrics",
      category: "Workspace",
    },
    {
      key: PERMISSIONS.CAN_VIEW_AUDIT,
      name: "View Audit Log",
      description: "Can view workspace activity and security logs",
      category: "Workspace",
    },
    {
      key: PERMISSIONS.CAN_EXPORT,
      name: "Export Data",
      description: "Can export contacts, messages, and reports",
      category: "Data Management",
    },
    {
      key: PERMISSIONS.CAN_DELETE,
      name: "Delete Data",
      description: "Can delete messages and archived connections",
      category: "Data Management",
    },
    {
      key: PERMISSIONS.CAN_VIEW_SALES_OVERVIEW,
      name: "View Sales Overview",
      description:
        "Can see the sales overview, and sales numbers on the dashboard",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_VIEW_CUSTOMERS,
      name: "View Customers",
      description: "Can see customers and the territory map",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_ADD_CUSTOMERS,
      name: "Add Customers",
      description: "Can add customers",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_EDIT_CUSTOMERS,
      name: "Edit Customers",
      description: "Can edit, archive and link customers",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_DELETE_CUSTOMERS,
      name: "Delete Customers",
      description: "Can permanently delete customers",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_VIEW_ORDERS,
      name: "View Orders",
      description: "Can see orders and the sales overview",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_ADD_ORDERS,
      name: "Add Orders",
      description: "Can take orders and approve AI orders",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_EDIT_ORDERS,
      name: "Edit Orders",
      description: "Can edit orders and move them between steps",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_CANCEL_ORDERS,
      name: "Cancel Orders",
      description: "Can cancel orders and mark them returned",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_DELIVER_ORDERS,
      name: "Deliveries",
      description: "Can assign riders, book couriers and record deliveries",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_DELETE_ORDERS,
      name: "Delete Orders",
      description: "Can permanently delete orders",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_VIEW_PRODUCTS,
      name: "View Products",
      description: "Can see products, prices and stock",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_ADD_PRODUCTS,
      name: "Add Products",
      description: "Can add products",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_EDIT_PRODUCTS,
      name: "Edit Products",
      description: "Can edit products and prices, and archive them",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_CHANGE_STOCK,
      name: "Change Stock",
      description: "Can change stock and mark products sold out",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_DELETE_PRODUCTS,
      name: "Delete Products",
      description: "Can permanently delete products",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_VIEW_REVENUE,
      name: "View Payments and Totals",
      description: "Can see the payments page and sales totals",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_TAKE_PAYMENTS,
      name: "Record Payments",
      description: "Can record payments and refunds",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_VOID_PAYMENTS,
      name: "Undo Payments",
      description: "Can take back a recorded payment",
      category: "Sales",
    },
    {
      key: PERMISSIONS.CAN_IMPORT_SALES,
      name: "Import Sales Data",
      description: "Can import customers and orders from Excel or CSV",
      category: "Sales",
    },
  ];
}
