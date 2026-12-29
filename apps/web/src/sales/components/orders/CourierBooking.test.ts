import { describe, expect, test } from "bun:test";
import { isComplete } from "./CourierBooking";

const parcel = {
  id: "1",
  customerName: "Karim",
  phone: "+880 1711-000111",
  address: "Mirpur, Dhaka",
  note: null,
  neededAt: null,
  collectBdt: 0,
};

describe("isComplete", () => {
  test("sends without a form only when nothing is missing", () => {
    expect(isComplete(parcel)).toBe(true);
    expect(isComplete({ ...parcel, phone: "01711000111" })).toBe(true);
    expect(isComplete({ ...parcel, phone: null })).toBe(false);
    expect(isComplete({ ...parcel, phone: "0171100011" })).toBe(false);
    expect(isComplete({ ...parcel, address: "  " })).toBe(false);
    expect(isComplete({ ...parcel, address: "x".repeat(251) })).toBe(false);
    expect(isComplete({ ...parcel, collectBdt: null })).toBe(false);
  });
});
