import type { GrantablePermission, MemberPermissions } from "@converra/shared";

export interface PermissionOption {
  key: GrantablePermission;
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
        description: "See members, change roles and remove people below them.",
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
        label: "Manage connections and settings",
        description:
          "Connections, and the settings of AI replies, labels, catalogs and Sales.",
      },
      {
        key: "can_view_dashboard",
        label: "View dashboard",
        description:
          "Message and reply-time reports. Sales cards need Sales overview.",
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
        description: "Download contacts, messages and reports.",
      },
      {
        key: "can_delete",
        label: "Delete messages",
        description: "Also erases disconnected accounts with their chats.",
      },
    ],
  },
];

/** The columns of the sales table. */
export const SALES_COLUMNS = ["View", "Add", "Edit", "Delete"] as const;

type SalesColumn = (typeof SALES_COLUMNS)[number];

export const salesRows: {
  label: string;
  cells: Partial<Record<SalesColumn, PermissionOption>>;
}[] = [
  {
    label: "Customers",
    cells: {
      View: {
        key: "can_view_customers",
        label: "View customers",
        description: "Customers and the map.",
      },
      Add: {
        key: "can_add_customers",
        label: "Add customers",
        description: "New customers.",
      },
      Edit: {
        key: "can_edit_customers",
        label: "Edit customers",
        description: "Details, archiving, and links to chats.",
      },
      Delete: {
        key: "can_delete_customers",
        label: "Delete customers",
        description: "Permanently.",
      },
    },
  },
  {
    label: "Orders",
    cells: {
      View: {
        key: "can_view_orders",
        label: "View orders",
        description: "Orders with their payments, and the overview.",
      },
      Add: {
        key: "can_add_orders",
        label: "Add orders",
        description: "New orders, also from chats and the AI.",
      },
      Edit: {
        key: "can_edit_orders",
        label: "Edit orders",
        description: "Items, prices and steps.",
      },
      Delete: {
        key: "can_delete_orders",
        label: "Delete orders",
        description: "Permanently.",
      },
    },
  },
  {
    label: "Products",
    cells: {
      View: {
        key: "can_view_products",
        label: "View products",
        description: "Products, prices and stock.",
      },
      Add: {
        key: "can_add_products",
        label: "Add products",
        description: "New products.",
      },
      Edit: {
        key: "can_edit_products",
        label: "Edit products",
        description: "Details, prices and archiving.",
      },
      Delete: {
        key: "can_delete_products",
        label: "Delete products",
        description: "Permanently.",
      },
    },
  },
  {
    label: "Payments",
    cells: {
      View: {
        key: "can_view_revenue",
        label: "View payments and totals",
        description: "The payments page, dues and sales totals.",
      },
      Add: {
        key: "can_take_payments",
        label: "Record payments",
        description: "Payments and refunds.",
      },
      Delete: {
        key: "can_void_payments",
        label: "Undo payments",
        description: "Take back a recorded payment.",
      },
    },
  },
];

export const salesExtras: PermissionOption[] = [
  {
    key: "can_view_sales_overview",
    label: "Sales overview",
    description:
      "The overview page, and sales cards on the dashboard. Amounts also need View on payments.",
  },
  {
    key: "can_cancel_orders",
    label: "Cancel orders",
    description: "Cancel an order or mark it returned.",
  },
  {
    key: "can_deliver_orders",
    label: "Deliveries",
    description: "Assign riders, book couriers and record the cash collected.",
  },
  {
    key: "can_change_stock",
    label: "Change stock",
    description: "Count stock and mark products sold out. Prices stay locked.",
  },
  {
    key: "can_import_sales",
    label: "Import from Excel",
    description: "Add many customers and orders at once.",
  },
];

const salesOptions = [
  ...salesRows.flatMap((row) => Object.values(row.cells)),
  ...salesExtras,
];

export const permissionOptions = [
  ...permissionGroups.flatMap((group) => group.options),
  ...salesOptions,
];

/** What each permission is of no use without. */
const NEEDS: Partial<Record<GrantablePermission, GrantablePermission[]>> = {
  can_add_customers: ["can_view_customers"],
  can_edit_customers: ["can_view_customers"],
  can_delete_customers: ["can_view_customers"],
  can_view_sales_overview: ["can_view_orders"],
  // An order form picks a customer and products.
  can_add_orders: [
    "can_view_orders",
    "can_view_customers",
    "can_view_products",
  ],
  can_edit_orders: ["can_view_orders", "can_view_products"],
  can_cancel_orders: ["can_view_orders"],
  can_deliver_orders: ["can_view_orders"],
  can_delete_orders: ["can_view_orders"],
  can_add_products: ["can_view_products"],
  can_edit_products: ["can_view_products"],
  can_change_stock: ["can_view_products"],
  can_delete_products: ["can_view_products"],
  // Payments are recorded on the order: that shows no totals.
  can_view_revenue: ["can_view_orders"],
  can_take_payments: ["can_view_orders"],
  can_void_payments: ["can_view_orders"],
  can_import_sales: ["can_view_customers", "can_view_orders"],
};

/** Tick or untick one box, with those that go together with it. */
export function withPermission(
  permissions: MemberPermissions,
  key: GrantablePermission,
  allowed: boolean,
): MemberPermissions {
  const next = { ...permissions, [key]: allowed };
  if (allowed) for (const needed of NEEDS[key] ?? []) next[needed] = true;
  else {
    for (const { key: other } of salesOptions) {
      if (NEEDS[other]?.includes(key)) next[other] = false;
    }
  }
  return next;
}

const isView = (key: string) => key.startsWith("can_view_");
const isDelete = (key: string) =>
  salesRows.some((row) => row.cells.Delete?.key === key);

export const SALES_PRESETS: {
  label: string;
  allows: (key: GrantablePermission) => boolean;
}[] = [
  { label: "View only", allows: isView },
  { label: "No delete", allows: (key) => !isDelete(key) },
  { label: "Full access", allows: () => true },
];

type SalesPreset = (typeof SALES_PRESETS)[number];

export function withSalesPreset(
  permissions: MemberPermissions,
  preset: SalesPreset,
): MemberPermissions {
  const next = { ...permissions };
  for (const { key } of salesOptions) next[key] = preset.allows(key);
  return next;
}

export const matchesPreset = (
  permissions: MemberPermissions,
  preset: SalesPreset,
) => salesOptions.every(({ key }) => permissions[key] === preset.allows(key));
