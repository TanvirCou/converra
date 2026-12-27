import type { RiderStatus } from "./types/sales";

/** Marked sold out by a member, or counted and none left. */
export const isSoldOut = (product: {
  isAvailable: boolean;
  stockQty: number | null;
}) =>
  !product.isAvailable || (product.stockQty !== null && product.stockQty <= 0);

/** The counted products an order needs more of than there is. */
export function findShort<
  P extends { id: string; stockQty: number | null },
>(
  products: P[],
  items: { productId?: string | null; quantity: number }[],
): P[] {
  const wanted = new Map<string, number>();
  for (const { productId, quantity } of items) {
    if (productId)
      wanted.set(productId, (wanted.get(productId) ?? 0) + quantity);
  }
  return products.filter(
    ({ id, stockQty }) => stockQty !== null && (wanted.get(id) ?? 0) > stockQty,
  );
}

export const RIDER_STATUS_LABELS: Record<RiderStatus, string> = {
  assigned: "Given to the rider",
  on_way: "On the way",
  delivered: "Delivered",
  failed: "Not delivered",
};

const COURIER_STATUS_LABELS: Record<string, string> = {
  in_review: "Booked, waiting for Steadfast to review it",
  pending: "Being delivered",
  hold: "On hold",
  delivered: "Delivered",
  partial_delivered: "Partly delivered",
  cancelled: "Cancelled by the courier",
  delivered_approval_pending: "Delivered, waiting for approval",
  partial_delivered_approval_pending: "Partly delivered, waiting for approval",
  cancelled_approval_pending: "Cancelled, waiting for approval",
};

/** The courier's status in words; an unknown one is shown as it came. */
export const courierStatusLabel = (status: string | null) =>
  status
    ? (COURIER_STATUS_LABELS[status] ?? status.replace(/_/g, " "))
    : "Booked";
