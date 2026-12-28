import { describe, expect, test } from "bun:test";
import {
  isAdminRole,
  type MemberPermissions,
  ROLE_PERMISSION_PRESETS,
  resolvePermissions,
} from "./company";

describe("ROLE_PERMISSION_PRESETS", () => {
  test("members answer chats and take orders", () => {
    expect(ROLE_PERMISSION_PRESETS.member).toEqual({
      // Chat and messaging
      can_view_all_chats: true,
      can_send_messages: true,
      can_send_bulk_messages: false,
      // Contact management
      can_assign_contacts: true,
      // Team management
      can_manage_team: false,
      can_invite: false,
      // Workspace administration
      can_manage_connections: false,
      can_view_dashboard: false,
      can_view_audit: false,
      // Data management
      can_export: false,
      can_delete: false,
      // Sales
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
    } satisfies MemberPermissions);
  });

  test("a moderator runs the day, but deletes nothing and sets nothing up", () => {
    const { moderator, member } = ROLE_PERMISSION_PRESETS;
    const keys = Object.keys(moderator) as (keyof MemberPermissions)[];
    expect(keys.filter((key) => !moderator[key])).toEqual([
      "can_manage_team",
      "can_invite",
      "can_manage_connections",
      "can_view_audit",
      "can_export",
      "can_delete",
      "can_delete_customers",
      "can_delete_orders",
      "can_delete_products",
      "can_view_revenue",
      "can_void_payments",
      "can_import_sales",
    ]);
    // Moving up a role never takes anything away.
    expect(keys.filter((key) => member[key] && !moderator[key])).toEqual([]);
    expect(isAdminRole("moderator")).toBe(false);
  });

  test("owner and admin keep every permission", () => {
    expect(Object.values(ROLE_PERMISSION_PRESETS.owner).every(Boolean)).toBe(
      true,
    );
    expect(Object.values(ROLE_PERMISSION_PRESETS.admin).every(Boolean)).toBe(
      true,
    );
  });
});

describe("resolvePermissions", () => {
  const granted = (overrides: Record<string, boolean>) => {
    const before = ROLE_PERMISSION_PRESETS.member;
    const after = resolvePermissions("member", overrides);
    return Object.keys(after).filter(
      (key) =>
        after[key as keyof MemberPermissions] &&
        !before[key as keyof MemberPermissions],
    );
  };

  test("keeps what the former, wider permissions allowed", () => {
    expect(granted({ can_manage_businesses: true })).toEqual([
      "can_edit_customers",
    ]);
    expect(granted({ can_manage_orders: true })).toEqual([
      "can_edit_orders",
      "can_cancel_orders",
      "can_deliver_orders",
      "can_take_payments",
    ]);
    expect(granted({ can_manage_products: true })).toEqual([
      "can_add_products",
      "can_edit_products",
      "can_change_stock",
    ]);
    expect(granted({ can_delete_sales: true })).toEqual([
      "can_delete_customers",
      "can_delete_orders",
      "can_delete_products",
      "can_void_payments",
    ]);
  });

  test("lets a new choice win over a former one", () => {
    const access = resolvePermissions("admin", {
      can_delete_sales: false,
      can_delete_products: true,
      can_manage_orders: true,
      can_cancel_orders: false,
    });
    expect(access).toMatchObject({
      can_delete_customers: false,
      can_delete_orders: false,
      can_delete_products: true,
      can_add_orders: true,
      can_cancel_orders: false,
    });
    expect(access).not.toHaveProperty("can_delete_sales");
  });

  test("opens Sales for whoever sees a part of it", () => {
    expect(
      resolvePermissions("admin", { can_view_sales: false }),
    ).toMatchObject({ can_view_sales: false, can_view_orders: false });
    const none = { can_view_customers: false, can_view_orders: false };
    expect(resolvePermissions("member", none).can_view_sales).toBe(true);
    expect(
      resolvePermissions("member", { ...none, can_view_products: false })
        .can_view_sales,
    ).toBe(false);
  });

  test("shows the overview only to whoever sees orders", () => {
    expect(resolvePermissions("moderator").can_view_sales_overview).toBe(true);
    expect(
      resolvePermissions("moderator", { can_view_orders: false })
        .can_view_sales_overview,
    ).toBe(false);
    const given = { can_view_sales_overview: true };
    expect(resolvePermissions("member", given).can_view_sales_overview).toBe(
      true,
    );
  });

  test("never weakens an owner", () => {
    expect(resolvePermissions("owner", { can_view_orders: false })).toEqual(
      ROLE_PERMISSION_PRESETS.owner,
    );
  });
});
