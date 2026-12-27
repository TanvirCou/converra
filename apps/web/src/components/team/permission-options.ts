import type { MemberPermissions } from "@converra/shared";

export interface PermissionOption {
  key: keyof MemberPermissions;
  label: string;
  description: string;
}

export interface PermissionGroup {
  label: string;
  options: PermissionOption[];
}

export const permissionGroups: PermissionGroup[] = [
  {
    label: "Chat and messaging",
    options: [
      {
        key: "can_view_all_chats",
        label: "View all chats and groups",
        description: "Otherwise only assigned conversations are visible.",
      },
      {
        key: "can_send_messages",
        label: "Send messages",
        description: "Reply to visible WhatsApp conversations.",
      },
      {
        key: "can_send_bulk_messages",
        label: "Send broadcasts",
        description: "Schedule bulk broadcast messages to many contacts.",
      },
    ],
  },
  {
    label: "Contact management",
    options: [
      {
        key: "can_assign_contacts",
        label: "Assign contacts",
        description: "Assign and reassign conversations.",
      },
    ],
  },
  {
    label: "Team management",
    options: [
      {
        key: "can_manage_team",
        label: "Manage team",
        description: "View members and perform hierarchy-allowed actions.",
      },
      {
        key: "can_invite",
        label: "Invite members",
        description: "Create, resend, and cancel invitations.",
      },
    ],
  },
  {
    label: "Workspace administration",
    options: [
      {
        key: "can_manage_connections",
        label: "Manage connections",
        description: "Manage WhatsApp connections.",
      },
      {
        key: "can_view_dashboard",
        label: "View dashboard",
        description: "Access workspace analytics.",
      },
      {
        key: "can_view_audit",
        label: "View audit log",
        description: "Access activity and security history.",
      },
    ],
  },
  {
    label: "Data management",
    options: [
      {
        key: "can_export",
        label: "Export data",
        description: "Export workspace records.",
      },
      {
        key: "can_delete",
        label: "Delete data",
        description: "Perform destructive data actions.",
      },
    ],
  },
  {
    label: "Sales",
    options: [
      {
        key: "can_view_sales",
        label: "View Sales",
        description: "Can open businesses, orders, products and the territory map.",
      },
      {
        key: "can_manage_businesses",
        label: "Manage Businesses",
        description: "Can add, edit, archive and link client businesses.",
      },
      {
        key: "can_manage_orders",
        label: "Manage Orders",
        description: "Can record, edit and cancel orders.",
      },
      {
        key: "can_manage_products",
        label: "Manage Products",
        description: "Can add, edit and archive products.",
      },
      {
        key: "can_import_sales",
        label: "Import Sales Data",
        description: "Can import businesses and orders from Excel or CSV.",
      },
      {
        key: "can_view_revenue",
        label: "View Revenue",
        description: "Can see revenue totals on the sales dashboard.",
      },
      {
        key: "can_delete_sales",
        label: "Delete Sales Records",
        description: "Can permanently delete businesses, orders and products.",
      },
    ],
  },
];

export const permissionOptions = permissionGroups.flatMap(
  (group) => group.options,
);
