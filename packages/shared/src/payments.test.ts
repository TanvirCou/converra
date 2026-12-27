import { describe, expect, it } from "bun:test";
import { invoiceLabel, orderBalance } from "./payments";

describe("order balance", () => {
  const order = {
    status: "PENDING",
    totalBdt: 500,
    paidBdt: 0,
    tracksPayment: true,
  };
  const balance = (changes: Partial<typeof order>) =>
    orderBalance({ ...order, ...changes });

  it("goes from unpaid to paid", () => {
    expect(balance({})).toMatchObject({ state: "unpaid", dueBdt: 500 });
    expect(balance({ paidBdt: 199.9 })).toMatchObject({
      state: "partial",
      dueBdt: 300.1,
    });
    expect(balance({ paidBdt: 500 })).toMatchObject({
      state: "paid",
      dueBdt: 0,
    });
  });

  it("owes the customer after an overpayment or a cancellation", () => {
    expect(balance({ paidBdt: 600 })).toMatchObject({
      state: "refund",
      refundBdt: 100,
    });
    expect(balance({ status: "CANCELLED", paidBdt: 200 })).toMatchObject({
      state: "refund",
      dueBdt: 0,
      refundBdt: 200,
    });
    expect(balance({ status: "RETURNED" })).toMatchObject({
      state: "none",
      dueBdt: 0,
    });
  });

  it("never claims a due it does not know about", () => {
    expect(balance({ tracksPayment: false })).toMatchObject({
      state: "none",
      dueBdt: 0,
    });
  });

  it("numbers invoices", () => {
    expect(invoiceLabel(7)).toBe("INV-0007");
    expect(invoiceLabel(12345)).toBe("INV-12345");
  });
});
