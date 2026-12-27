import { describe, expect, test } from "bun:test";
import { latestSyncSlot } from "../saas-scheduler.service.js";
import { normalizePhone } from "../sales/context.js";
import { mapCourierStatus, mapImportStatus } from "../sales/status.js";
import { addPeriod, nextPeriodEnd } from "./billing.service.js";
import { resolveAccessState } from "./entitlements.service.js";

const at = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("subscription periods", () => {
  test("state follows the period, the grace days and suspension", () => {
    const state = (now: string, suspended: Date | null = null) =>
      resolveAccessState(
        {
          status: "active",
          current_period_end: at("2026-03-10"),
          suspended_at: suspended,
        },
        at(now),
        3,
      );
    expect(state("2026-03-09")).toBe("active");
    expect(state("2026-03-10")).toBe("grace");
    expect(state("2026-03-13")).toBe("expired");
    expect(state("2026-03-01", at("2026-02-01"))).toBe("suspended");
  });

  test("a month from the 31st ends inside the next month", () => {
    expect(addPeriod(at("2026-01-31"), "monthly")).toEqual(at("2026-02-28"));
    expect(addPeriod(at("2028-02-29"), "yearly")).toEqual(at("2029-02-28"));
  });

  test("paid time left is kept, trial time is not", () => {
    const next = (
      status: "trialing" | "active",
      samePlan: boolean,
      newMonthlyPrice: number,
    ) =>
      nextPeriodEnd({
        now: at("2026-01-01"),
        cycle: "monthly",
        current: {
          status,
          periodEnd: at("2026-01-11"),
          samePlan,
          monthlyPrice: 1000,
        },
        newMonthlyPrice,
      });
    expect(next("active", true, 1000)).toEqual(at("2026-02-11"));
    // Ten days at half the price are worth five.
    expect(next("active", false, 2000)).toEqual(at("2026-02-06"));
    expect(next("trialing", true, 1000)).toEqual(at("2026-02-01"));
  });
});

describe("courier rules", () => {
  test("statuses", () => {
    const statuses = {
      delivered: "COMPLETED",
      delivered_approval_pending: "COMPLETED",
      partial_delivered: "PARTIAL",
      cancelled_approval_pending: "CANCELLED",
      returned: "CANCELLED",
      undelivered: "PENDING",
      in_review: "PENDING",
      something: null,
    } as const;
    for (const [raw, expected] of Object.entries(statuses)) {
      expect(mapCourierStatus(raw)).toBe(expected);
    }
    expect(mapImportStatus("Approved")).toBe("COMPLETED");
    expect(mapImportStatus("Paid")).toBe("COMPLETED");
    expect(mapImportStatus("Rejected")).toBe("CANCELLED");
    expect(mapImportStatus("")).toBe("PENDING");
  });

  test("phone forms are equal", () => {
    for (const phone of [
      "01712345678",
      "+880 1712-345678",
      "008801712345678",
    ]) {
      expect(normalizePhone(phone)).toBe("01712345678");
    }
  });

  test("the sync slot is the latest one passed", () => {
    expect(latestSyncSlot(new Date("2026-05-02T10:59:00Z"))).toEqual(
      new Date("2026-05-01T11:00:00Z"),
    );
    // Nothing more until the next afternoon.
    expect(latestSyncSlot(new Date("2026-05-02T20:30:00Z"))).toEqual(
      new Date("2026-05-02T11:00:00Z"),
    );
    expect(latestSyncSlot(new Date("2026-05-02T11:00:00Z"))).toEqual(
      new Date("2026-05-02T11:00:00Z"),
    );
  });
});
