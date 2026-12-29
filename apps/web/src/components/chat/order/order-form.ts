import {
  type ChatOrderInput,
  type ChatOrderStart,
  type DraftItem,
  type Fulfilment,
  type ItemChoice,
  itemName,
  neededText,
  type OrderItemInput,
  productUnitPrice,
} from "@converra/shared";
import { formatBdt } from "@/lib/api/billing";

type Product = Omit<ChatOrderStart["products"][number], "unit" | "category">;

/** One line of the form. Numbers stay text until the order is saved. */
export interface OrderLine {
  key: string;
  productId: string | null;
  name: string;
  quantity: string;
  price: string;
  choices: ItemChoice[];
  /** The price the catalog gave, so a price typed by hand is left alone. */
  listPrice: string;
  /** For this item only. Null until someone wants to write one. */
  note: string | null;
}

export const newLine = (line: Partial<OrderLine> = {}): OrderLine => ({
  key: crypto.randomUUID(),
  productId: null,
  name: "",
  quantity: "1",
  price: "",
  choices: [],
  listPrice: "",
  note: null,
  ...line,
});

export const fromItem = (item: OrderItemInput): OrderLine =>
  newLine({
    productId: item.productId ?? null,
    name: item.sourceProductName ?? "",
    quantity: String(item.quantity),
    price: String(item.unitPriceBdt),
    choices: item.choices ?? [],
    listPrice: String(item.unitPriceBdt),
  });

/** A line as the AI wrote it down. An unknown price is left to fill in. */
export const fromDraftItem = (item: DraftItem): OrderLine => {
  const price = item.unitPriceBdt === null ? "" : String(item.unitPriceBdt);
  return newLine({
    productId: item.productId,
    name: item.sourceProductName,
    quantity: String(item.quantity),
    choices: item.choices,
    price,
    listPrice: price,
    note: item.note ?? null,
  });
};

/** A typed amount, or null when it is not one. */
export function amount(value: string): number | null {
  const text = value.trim();
  const parsed = Number(text);
  return text && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** The line with another quantity, at the price the catalog has for that. */
export function withQuantity(
  line: OrderLine,
  quantity: string,
  product: Product | undefined,
): OrderLine {
  const price =
    product && line.price === line.listPrice
      ? productUnitPrice(product, line.choices, amount(quantity) ?? 0)
      : null;
  return price === null
    ? { ...line, quantity }
    : { ...line, quantity, price: String(price), listPrice: String(price) };
}

/**
 * Adding the same product with the same choices adds one more of it, but never
 * to a line with a note: that one is special.
 */
export function addProduct(
  lines: OrderLine[],
  product: Product,
  choices: ItemChoice[] = [],
): OrderLine[] {
  const same = JSON.stringify(choices);
  const existing = lines.find(
    (line) =>
      line.productId === product.id &&
      JSON.stringify(line.choices) === same &&
      !line.note?.trim(),
  );
  if (existing) {
    const quantity = String((amount(existing.quantity) ?? 0) + 1);
    return lines.map((line) =>
      line === existing ? withQuantity(line, quantity, product) : line,
    );
  }
  const line = newLine({
    productId: product.id,
    name: itemName(product.name, choices),
    choices,
  });
  return [...lines, withQuantity(line, "1", product)];
}

export function orderTotal(lines: OrderLine[], fee: string): number {
  const sum = lines.reduce(
    (total, line) =>
      total + (amount(line.quantity) ?? 0) * (amount(line.price) ?? 0),
    amount(fee) ?? 0,
  );
  return Math.round(sum * 100) / 100;
}

/** The first thing to fix before the order can be saved. */
export function orderProblem(form: {
  lines: OrderLine[];
  fee: string;
  fulfilment: Fulfilment;
  tableName: string;
  name: string;
  phone: string;
  address: string;
  /** The day it is needed; null for as soon as possible. */
  neededDay: string | null;
  /** Money received already, as typed. */
  paid: string;
}): string | null {
  const delivery = form.fulfilment === "delivery";
  if (!form.name.trim()) return "Enter the customer's name.";
  if (form.fulfilment === "dine_in" && !form.tableName.trim()) {
    return "Enter the table.";
  }
  if (delivery && !form.phone.trim()) {
    return "Enter a phone number for the delivery.";
  }
  if (delivery && !form.address.trim()) {
    return "Enter the delivery address.";
  }
  if (form.neededDay === "") return "Choose the day it is needed.";
  if (form.lines.length === 0) return "Add at least one item.";
  for (const line of form.lines) {
    if (!line.name.trim()) return "Every item needs a name.";
    if (!amount(line.quantity)) return `Enter a quantity for ${line.name}.`;
    if (amount(line.price) === null) return `Enter a price for ${line.name}.`;
  }
  if (delivery && form.fee.trim() && amount(form.fee) === null) {
    return "Enter the delivery charge as a number.";
  }
  if (form.paid.trim() && amount(form.paid) === null) {
    return "Enter the money received as a number.";
  }
  if (
    (amount(form.paid) ?? 0) > orderTotal(form.lines, delivery ? form.fee : "")
  ) {
    return "The money received is more than the total.";
  }
  return null;
}

/**
 * Coordinates in pasted text: "23.80, 90.36", or a full Google Maps link. A
 * link names the place itself in `!3d…!4d…`, and only the view in `@…`.
 */
export function parsePin(
  value: string,
): { latitude: number; longitude: number } | null {
  const decoded = value.replace(/%2C/gi, ",").replace(/\+/g, " ");
  const match =
    decoded.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ??
    decoded.match(/(-?\d{1,2}\.\d{2,})\s*,\s*(-?\d{1,3}\.\d{2,})/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;
}

/** The message a member can check and send to the customer. */
export function orderSummary(
  order: Pick<
    ChatOrderInput,
    | "items"
    | "deliveryFeeBdt"
    | "fulfilment"
    | "tableName"
    | "address"
    | "note"
    | "neededAt"
  > & {
    orderNumber: string;
    totalBdt: number;
    phone?: string;
    paidBdt?: number;
    bkashNumber?: string | null;
  },
): string {
  const delivery = order.fulfilment === "delivery";
  const paid = order.paidBdt ?? 0;
  const due = Math.round((order.totalBdt - paid) * 100) / 100;
  return [
    `Your order ${order.orderNumber}`,
    "",
    ...order.items.flatMap((item) => [
      `${item.quantity} x ${item.sourceProductName}: ${formatBdt(
        Math.round(item.quantity * item.unitPriceBdt * 100) / 100,
      )}`,
      ...(item.note ? [`   ${item.note}`] : []),
    ]),
    ...(delivery && order.deliveryFeeBdt
      ? [`Delivery charge: ${formatBdt(order.deliveryFeeBdt)}`]
      : []),
    `Total: ${formatBdt(order.totalBdt)}`,
    ...(paid > 0 ? [`Paid: ${formatBdt(paid)}`, `Due: ${formatBdt(due)}`] : []),
    ...(due > 0 && order.bkashNumber
      ? [`You can pay by bKash: ${order.bkashNumber}`]
      : []),
    "",
    delivery
      ? `Delivery to: ${order.address}`
      : order.tableName
        ? `Table: ${order.tableName}`
        : "You will pick it up.",
    ...(delivery && order.phone ? [`Phone: ${order.phone}`] : []),
    ...(order.neededAt ? [`Needed: ${neededText(order.neededAt)}`] : []),
    ...(order.note ? [`Note: ${order.note}`] : []),
    "",
    "Please check it and tell us if anything is wrong.",
  ].join("\n");
}
