import { describe, expect, it } from "bun:test";
import { findShort, isSoldOut } from "./stock";

describe("stock", () => {
  it("is sold out when marked so, or when a counted product ran out", () => {
    expect(isSoldOut({ isAvailable: true, stockQty: null })).toBe(false);
    expect(isSoldOut({ isAvailable: true, stockQty: 1 })).toBe(false);
    expect(isSoldOut({ isAvailable: true, stockQty: 0 })).toBe(true);
    expect(isSoldOut({ isAvailable: true, stockQty: -2 })).toBe(true);
    expect(isSoldOut({ isAvailable: false, stockQty: 5 })).toBe(true);
  });

  it("adds up the lines of one product before comparing", () => {
    const products = [
      { id: "a", stockQty: 3 },
      { id: "b", stockQty: null },
    ];
    const line = { productId: "a", quantity: 2 };
    expect(findShort(products, [line])).toEqual([]);
    expect(findShort(products, [line, line])).toEqual([products[0]]);
    expect(findShort(products, [{ productId: "b", quantity: 99 }])).toEqual([]);
  });
});
