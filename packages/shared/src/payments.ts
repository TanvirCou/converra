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

/** Rows on one page of the Payments lists. */
export const PAYMENTS_PAGE_SIZE = 10;

/** The page asked for, or the last one when the list has become shorter. */
export const paymentsPage = (asked: number, count: number) =>
  Math.min(
    Math.max(1, asked),
    Math.max(1, Math.ceil(count / PAYMENTS_PAGE_SIZE)),
  );

/** Finds a customer by part of the name, or of the number however it is written. */
export function matchesCustomer(
  search: string,
  customer: { name: string; phone: string | null },
): boolean {
  const wanted = search.trim().toLowerCase();
  if (customer.name.toLowerCase().includes(wanted)) return true;
  if (!/^[\d\s+()-]+$/.test(wanted)) return false;
  // 01711…, 8801711… and +880 1711… are the same number.
  const digits = wanted.replace(/\D/g, "").replace(/^(?:00)?(?:88)?0/, "");
  return (
    digits.length > 0 &&
    (customer.phone ?? "").replace(/\D/g, "").includes(digits)
  );
}
