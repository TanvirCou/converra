import { describe, expect, test } from "bun:test";
import type { SalesSettings } from "@converra/shared";
import {
  type InvoiceOrder,
  invoiceCaption,
  invoiceContent,
} from "./invoice-content";
import { wrapText } from "./invoice-picture";

const settings = {
  invoice: { name: null, address: "Mirpur 10", phone: null, note: "Thanks" },
  bkashNumber: "01711000000",
} as SalesSettings;
const order = (more: object = {}) =>
  ({
    id: "0123456789",
    externalOrderId: "1042",
    status: "PENDING",
    invoicedAt: "2026-12-01T06:00:00.000Z",
    tableName: null,
    deliveryAddress: "House 4",
    deliveryPhone: null,
    deliveryFeeBdt: 80,
    totalBdt: 980,
    business: { name: "Karim", address: "Old", area: null, phoneRaw: "017" },
    items: [
      {
        id: "i",
        sourceProductName: "মধু",
        quantity: 2,
        unitPriceBdt: 450,
        lineTotal: 900,
      },
    ],
    payments: [
      {
        id: "p",
        kind: "payment",
        method: "bkash",
        reference: "TX1",
        amountBdt: 480,
        voided: false,
        createdAt: "2026-12-02T06:00:00.000Z",
      },
      { id: "v", kind: "payment", method: "cash", amountBdt: 99, voided: true },
    ],
    balance: { state: "partial", dueBdt: 500, refundBdt: 0 },
    ...more,
  }) as unknown as InvoiceOrder;

describe("an invoice", () => {
  test("says who, what, what is paid and what is due", () => {
    const content = invoiceContent(order(), 7, settings, "Meghna");
    expect(content).toMatchObject({
      shopName: "Meghna",
      shopLines: ["Mirpur 10"],
      title: "Invoice INV-0007",
      billTo: ["Karim", "House 4", "017"],
      items: [{ name: "মধু", quantity: 2, price: "৳450", amount: "৳900" }],
      bkash: "01711000000",
      note: "Thanks",
      stopped: null,
    });
    expect(content.totals.map((t) => t.value)).toEqual([
      "৳80",
      "৳980",
      "−৳480",
      "৳500",
    ]);
    expect(invoiceCaption(content)).toBe(
      "Invoice INV-0007\nTotal: ৳980\nDue: ৳500",
    );
  });

  test("says when the order is needed, if a day was set", () => {
    const facts = (neededAt: string | null) =>
      invoiceContent(order({ neededAt }), 7, settings, "Meghna").facts;
    expect(facts("2027-01-01T17:00")).toContain("Needed: Fri 1 Jan, 5:00 PM");
    expect(facts(null).join()).not.toContain("Needed");
  });

  test("asks for no money that is not due", () => {
    const content = invoiceContent(
      order({
        status: "CANCELLED",
        balance: { state: "paid", dueBdt: 0, refundBdt: 480 },
      }),
      7,
      settings,
      "Meghna",
    );
    expect(content.bkash).toBeNull();
    expect(content.stopped).toBe("Cancelled");
    expect(invoiceCaption(content)).toEndWith("To refund: ৳480");
    const paid = order({
      balance: { state: "paid", dueBdt: 0, refundBdt: 0 },
    });
    expect(invoiceCaption(invoiceContent(paid, 7, settings, "M"))).toBe(
      "Invoice INV-0007\nTotal: ৳980\nPaid in full",
    );
  });

  test("breaks long lines without losing or splitting a letter", () => {
    const measure = (text: string) => text.length;
    expect(wrapText("one two three", 7, measure)).toEqual(["one two", "three"]);
    expect(wrapText("a\n\nb", 5, measure)).toEqual(["a", "", "b"]);
    const word = "ক্ষুদ্রঋণপ্রতিষ্ঠান";
    const lines = wrapText(`x ${word}`, 6, measure);
    expect(lines.slice(1).join("")).toBe(word);
    // No line starts with a sign, or right after the joiner of two letters.
    expect(lines.some((line) => /^\p{M}/u.test(line))).toBe(false);
    expect(lines.some((line) => line.endsWith("\u09cd"))).toBe(false);
    expect(lines.length).toBeGreaterThan(2);
  });
});
