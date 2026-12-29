import { describe, expect, it } from "bun:test";
import {
  invoiceLabel,
  matchesCustomer,
  orderBalance,
  paymentsPage,
} from "./payments";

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

describe("the lists on the Payments page", () => {
  const rima = { name: "Rima Khatun", phone: "+880 1711-000111" };

  it("finds a customer by name or number", () => {
    for (const text of ["rima", " KHATUN ", "01711000111", "8801711", "0111"]) {
      expect(matchesCustomer(text, rima)).toBe(true);
    }
    expect(
      matchesCustomer("01711", { name: "Local", phone: "01711000111" }),
    ).toBe(true);
    for (const text of ["karim", "01811", "shop 1711", "+"]) {
      expect(matchesCustomer(text, rima)).toBe(false);
    }
    expect(matchesCustomer("017", { name: "No number", phone: null })).toBe(
      false,
    );
  });

  it("stays on a page that exists", () => {
    expect([1, 2, 3, 9].map((page) => paymentsPage(page, 21))).toEqual([
      1, 2, 3, 3,
    ]);
    expect(paymentsPage(2, 10)).toBe(1);
    expect(paymentsPage(1, 0)).toBe(1);
  });
});
