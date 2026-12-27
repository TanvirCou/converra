import type { OrderBalance, PaymentMethod } from "./types/sales";

export const PAYMENT_METHODS: Record<PaymentMethod, string> = {
  cash: "Cash",
  bkash: "bKash",
  nagad: "Nagad",
  card: "Card",
  bank: "Bank",
  courier: "Courier (COD)",
};

const round = (value: number) => Math.round(value * 100) / 100;

/** What an order still needs, in either direction. */
export function orderBalance(order: {
  status: string;
  totalBdt: number | null;
  paidBdt: number;
  tracksPayment: boolean;
}): OrderBalance {
  const { paidBdt } = order;
  if (!order.tracksPayment) {
    return { state: "none", paidBdt, dueBdt: 0, refundBdt: 0 };
  }
  // Nothing is owed for goods that were not delivered.
  const stopped = order.status === "CANCELLED" || order.status === "RETURNED";
  const total = stopped ? 0 : (order.totalBdt ?? 0);
  const dueBdt = Math.max(0, round(total - paidBdt));
  const refundBdt = Math.max(0, round(paidBdt - total));
  const state =
    refundBdt > 0
      ? "refund"
      : total === 0
        ? "none"
        : dueBdt === 0
          ? "paid"
          : paidBdt > 0
            ? "partial"
            : "unpaid";
  return { state, paidBdt, dueBdt, refundBdt };
}

/** "INV-0042" */
export const invoiceLabel = (number: number) =>
  `INV-${String(number).padStart(4, "0")}`;
