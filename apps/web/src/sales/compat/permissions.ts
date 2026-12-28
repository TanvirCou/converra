import type { MemberPermissions } from "@converra/shared";

/** What a workspace member may do on the sales screens. */
export function toSalesPermissions(
  can: (permission: keyof MemberPermissions) => boolean,
) {
  return {
    canAddBusiness: can("can_add_customers"),
    canEditBusiness: can("can_edit_customers"),
    canDeleteBusiness: can("can_delete_customers"),
    canViewOrders: can("can_view_orders"),
    canRecordOrder: can("can_add_orders"),
    canUpdateOrder: can("can_edit_orders"),
    canCancelOrder: can("can_cancel_orders"),
    canDeliverOrder: can("can_deliver_orders"),
    canDeleteOrder: can("can_delete_orders"),
    canTakePayment: can("can_take_payments"),
    canVoidPayment: can("can_void_payments"),
    canInvoice:
      can("can_add_orders") ||
      can("can_edit_orders") ||
      can("can_take_payments"),
    canAddProduct: can("can_add_products"),
    canEditProduct: can("can_edit_products"),
    canSetAvailable: can("can_edit_products") || can("can_change_stock"),
    canDeleteProduct: can("can_delete_products"),
    canImport: can("can_import_sales"),
  };
}

export type SalesPermissions = ReturnType<typeof toSalesPermissions>;
export type SalesPermissionKey = keyof SalesPermissions;

export function hasPermission(
  permissions: Partial<SalesPermissions> | undefined,
  permission: SalesPermissionKey,
): boolean {
  return permissions?.[permission] === true;
}
