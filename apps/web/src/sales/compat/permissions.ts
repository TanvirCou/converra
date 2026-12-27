import type { MemberPermissions } from "@converra/shared";

export type SalesPermissionKey =
  | "canAddBusiness"
  | "canEditBusiness"
  | "canDeleteBusiness"
  | "canRecordOrder"
  | "canUpdateOrder"
  | "canDeleteOrder"
  | "canManageProducts"
  | "canDeleteProduct"
  | "canImport";

export type SalesPermissions = Record<SalesPermissionKey, boolean>;

/** What a workspace member may do on the sales screens. */
export function toSalesPermissions(
  can: (permission: keyof MemberPermissions) => boolean,
): SalesPermissions {
  const businesses = can("can_manage_businesses");
  const orders = can("can_manage_orders");
  const remove = can("can_delete_sales");
  return {
    canAddBusiness: businesses,
    canEditBusiness: businesses,
    canDeleteBusiness: remove,
    canRecordOrder: orders,
    canUpdateOrder: orders,
    canDeleteOrder: remove,
    canManageProducts: can("can_manage_products"),
    canDeleteProduct: remove,
    canImport: can("can_import_sales"),
  };
}

export function hasPermission(
  permissions: Partial<SalesPermissions> | undefined,
  permission: SalesPermissionKey,
): boolean {
  return permissions?.[permission] === true;
}
