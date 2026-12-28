import { describe, expect, test } from "bun:test";
import {
  type CompanyMemberRole,
  GRANTABLE_PERMISSIONS,
  type MemberPermissions,
  ROLE_PERMISSION_PRESETS,
} from "@converra/shared";
import {
  matchesPreset,
  permissionGroups,
  permissionOptions,
  SALES_PRESETS,
  withPermission,
  withSalesPreset,
} from "./permission-options";

/**
 * The invite modal and the member permissions dialog both render
 * `permissionGroups` pre-filled from `ROLE_PERMISSION_PRESETS`, so the preset
 * decides which checkboxes an invited member starts with.
 */
function enabledGroupsFor(role: CompanyMemberRole): string[] {
  const preset = ROLE_PERMISSION_PRESETS[role];
  return permissionGroups
    .filter((group) => group.options.every((option) => preset[option.key]))
    .map((group) => group.label);
}

describe("role presets against the permission UI groups", () => {
  test("every permission key is offered exactly once in the UI", () => {
    const keys = permissionOptions.map((option) => option.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.sort()).toEqual([...GRANTABLE_PERMISSIONS].sort());
  });

  test("moderators get all of chat and contacts; members send no bulk messages", () => {
    expect(enabledGroupsFor("moderator")).toEqual([
      "Chat and messaging",
      "Contact management",
    ]);
    expect(enabledGroupsFor("member")).toEqual(["Contact management"]);
  });

  test("members start by seeing sales and taking orders", () => {
    const member = ROLE_PERMISSION_PRESETS.member;
    const sales = permissionOptions.filter(
      ({ key }) =>
        !permissionGroups.some((g) => g.options.some((o) => o.key === key)),
    );
    expect(
      sales.filter(({ key }) => member[key]).map(({ key }) => key),
    ).toEqual([
      "can_view_customers",
      "can_add_customers",
      "can_view_orders",
      "can_add_orders",
      "can_view_products",
    ]);
  });

  test("owner and admin defaults enable every group", () => {
    const allGroups = permissionGroups.map((group) => group.label);
    expect(enabledGroupsFor("owner")).toEqual(allGroups);
    expect(enabledGroupsFor("admin")).toEqual(allGroups);
  });
});

describe("the sales table", () => {
  const all = ROLE_PERMISSION_PRESETS.admin;
  const [viewOnly, noDelete, full] = SALES_PRESETS;
  const none: MemberPermissions = { ...all };
  for (const key of GRANTABLE_PERMISSIONS) none[key] = false;
  const on = (permissions: MemberPermissions) =>
    GRANTABLE_PERMISSIONS.filter((key) => permissions[key]);

  test("ticks what a permission is of no use without", () => {
    expect(on(withPermission(none, "can_edit_products", true))).toEqual([
      "can_view_products",
      "can_edit_products",
    ]);
    // Recording a payment does not show the totals.
    expect(on(withPermission(none, "can_take_payments", true))).toEqual([
      "can_view_orders",
      "can_take_payments",
    ]);
  });

  test("unticking View takes away what needs it, and nothing else", () => {
    const access = withPermission(all, "can_view_products", false);
    expect(access).toMatchObject({
      can_edit_products: false,
      can_delete_products: false,
      can_change_stock: false,
      can_add_orders: false,
      can_view_orders: true,
      can_cancel_orders: true,
      can_edit_customers: true,
      can_delete: true,
    });
  });

  test("unticking Delete leaves the rest of the row", () => {
    const access = withPermission(all, "can_delete_products", false);
    expect(on(access)).toEqual(
      GRANTABLE_PERMISSIONS.filter((key) => key !== "can_delete_products"),
    );
  });

  test("ready-made choices change sales only", () => {
    expect(on(withSalesPreset(none, viewOnly))).toEqual([
      "can_view_sales_overview",
      "can_view_customers",
      "can_view_orders",
      "can_view_products",
      "can_view_revenue",
    ]);
    const kept = withSalesPreset(all, noDelete);
    expect(GRANTABLE_PERMISSIONS.filter((key) => !kept[key])).toEqual([
      "can_delete_customers",
      "can_delete_orders",
      "can_delete_products",
      "can_void_payments",
    ]);
    expect(withSalesPreset(kept, full)).toEqual(all);
    expect(matchesPreset(kept, noDelete)).toBe(true);
    expect(matchesPreset(all, noDelete)).toBe(false);
  });
});
