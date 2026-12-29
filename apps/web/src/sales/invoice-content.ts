import {
  invoiceLabel,
  neededText,
  PAYMENT_METHODS,
  type SalesSettings,
} from "@converra/shared";
import type { ComponentProps } from "react";
import { formatBdt, formatDay } from "@/lib/api/billing";
import type OrderDetailClient from "./components/orders/OrderDetailClient";

export type InvoiceOrder = ComponentProps<typeof OrderDetailClient>["order"];

export interface InvoiceContent {
  shopName: string;
  shopLines: string[];
  title: string;
  facts: string[];
  /** Set when the goods of this invoice were cancelled or came back. */
  stopped: string | null;
  billTo: string[];
  items: {
    id: string;
    name: string;
    quantity: number | null;
    price: string | null;
    amount: string;
  }[];
  totals: { key: string; label: string; value: string; strong: boolean }[];
  /** The number to pay to, while something is due. */
  bkash: string | null;
  note: string | null;
}

const signed = (value: number) =>
  value < 0 ? `−${formatBdt(-value)}` : formatBdt(value);

/** What an invoice says, for the printed sheet and the one sent in a chat. */
export function invoiceContent(
  order: InvoiceOrder,
  number: number,
  { invoice, bkashNumber }: Pick<SalesSettings, "invoice" | "bkashNumber">,
  workspaceName: string,
): InvoiceContent {
  const { balance, business } = order;
  const total = order.totalBdt ?? 0;
  const address = order.tableName
    ? `Table ${order.tableName}`
    : order.deliveryAddress || business.address || business.area;
  const line = (key: string, label: string, value: number, strong = false) => ({
    key,
    label,
    value: signed(value),
    strong,
  });
  return {
    shopName: invoice.name || workspaceName,
    shopLines: [invoice.address, invoice.phone].filter((v) => v !== null),
    title: `Invoice ${invoiceLabel(number)}`,
    facts: [
      ...(order.invoicedAt ? [`Date: ${formatDay(order.invoicedAt)}`] : []),
      `Order: ${order.externalOrderId ?? order.id.slice(0, 8)}`,
      ...(order.neededAt ? [`Needed: ${neededText(order.neededAt)}`] : []),
    ],
    stopped:
      order.status === "CANCELLED"
        ? "Cancelled"
        : order.status === "RETURNED"
          ? "Returned"
          : null,
    billTo: [
      business.name,
      address,
      order.deliveryPhone || business.phoneRaw,
    ].filter((v): v is string => Boolean(v)),
    items:
      order.items.length > 0
        ? order.items.map((item) => ({
            id: item.id,
            name: item.sourceProductName || item.productName || "Item",
            quantity: item.quantity,
            price: formatBdt(item.unitPriceBdt),
            amount: formatBdt(item.lineTotal),
          }))
        : [
            {
              id: "all",
              name: "Goods as ordered",
              quantity: null,
              price: null,
              amount: formatBdt(total),
            },
          ],
    totals: [
      ...(order.deliveryFeeBdt > 0
        ? [line("delivery", "Delivery charge", order.deliveryFeeBdt)]
        : []),
      line("total", "Total", total, true),
      ...order.payments
        .filter((payment) => !payment.voided)
        .map((payment) => {
          const refund = payment.kind === "refund";
          const reference = payment.reference ? ` ${payment.reference}` : "";
          return line(
            payment.id,
            `${refund ? "Refund" : "Paid"}, ${PAYMENT_METHODS[payment.method]}${reference}, ${formatDay(payment.createdAt)}`,
            refund ? payment.amountBdt : -payment.amountBdt,
          );
        }),
      ...(balance.refundBdt > 0
        ? [line("refund", "To refund", balance.refundBdt, true)]
        : balance.state !== "none"
          ? [line("due", "Due", balance.dueBdt, true)]
          : []),
    ],
    bkash: balance.dueBdt > 0 ? bkashNumber : null,
    note: invoice.note,
  };
}

/** The message that goes with the picture. */
export function invoiceCaption(content: InvoiceContent): string {
  const lines = content.totals.filter((line) => line.strong);
  return [
    content.title,
    ...lines.map(({ key, label, value }) =>
      key === "due" && value === formatBdt(0)
        ? "Paid in full"
        : `${label}: ${value}`,
    ),
  ].join("\n");
}
