import { describe, expect, test } from "bun:test";
import {
  byDue,
  deliveryNote,
  isForLater,
  isNeededAt,
  isPastNeed,
  neededLabel,
  neededText,
  shopDay,
  shopTime,
} from "./needed-at";

// Already the 30th in Bangladesh, still the 29th in UTC.
const NOW = "2026-12-29T19:30:00Z";

describe("when an order is needed", () => {
  test("follows the clock in Bangladesh", () => {
    expect(shopTime(NOW)).toBe("2026-12-30T01:30");
    expect(shopDay(NOW)).toBe("2026-12-30");
    expect(shopDay(NOW, 2)).toBe("2027-01-01");
  });

  test("accepts real days, with or without a time", () => {
    for (const good of ["2027-01-01", "2027-01-01T17:00", "2028-02-29"]) {
      expect(isNeededAt(good)).toBe(true);
    }
    for (const bad of [
      "",
      "2027-02-30",
      "2027-02-29",
      "2027-13-01",
      "2027-01-01T24:00",
      "2027-01-01T5:00",
      "2027-01-01T17:00:00Z",
      "Friday",
    ]) {
      expect(isNeededAt(bad)).toBe(false);
    }
  });

  test("is written in words", () => {
    expect(neededText("2027-01-01T17:00")).toBe("Fri 1 Jan, 5:00 PM");
    expect(neededText("2027-01-01T00:05")).toBe("Fri 1 Jan, 12:05 AM");
    expect(neededText("2027-01-01T12:00")).toBe("Fri 1 Jan, 12:00 PM");
    expect(neededText("2027-01-01")).toBe("Fri 1 Jan");
    expect(neededLabel("2026-12-30T17:00", NOW)).toBe("Today, 5:00 PM");
    expect(neededLabel("2026-12-31", NOW)).toBe("Tomorrow");
    expect(neededLabel("2027-01-01", NOW)).toBe("Fri 1 Jan");
  });

  test("tells later from late", () => {
    expect(isForLater("2026-12-31T00:10", NOW)).toBe(true);
    expect(isForLater("2026-12-30T23:00", NOW)).toBe(false);
    expect(isPastNeed("2026-12-30T01:29", NOW)).toBe(true);
    expect(isPastNeed("2026-12-30T01:30", NOW)).toBe(false);
    expect(isPastNeed("2026-12-30", NOW)).toBe(false);
    expect(isPastNeed("2026-12-29", NOW)).toBe(true);
  });

  test("puts what is due first in front", () => {
    const order = (neededAt: string | null, createdAt: string) => ({
      neededAt,
      createdAt,
    });
    const friday = order("2027-01-01T17:00", "2026-12-20T08:00:00Z");
    const evening = order("2026-12-29T19:00", "2026-12-21T08:00:00Z");
    // 2 PM and 1 PM in Bangladesh.
    const second = order(null, "2026-12-29T08:00:00Z");
    const first = order(null, "2026-12-29T07:00:00Z");
    expect([friday, second, evening, first].sort(byDue)).toEqual([
      first,
      second,
      evening,
      friday,
    ]);
  });

  test("goes to the courier with the note", () => {
    const neededAt = "2027-01-01T17:00";
    expect(deliveryNote({ neededAt, note: "Call first" })).toBe(
      "Needed Fri 1 Jan, 5:00 PM. Call first",
    );
    expect(deliveryNote({ neededAt, note: null })).toBe(
      "Needed Fri 1 Jan, 5:00 PM.",
    );
    expect(deliveryNote({ neededAt: null, note: null })).toBe("");
  });
});
