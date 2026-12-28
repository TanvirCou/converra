import { describe, expect, it } from "bun:test";
import type { Fulfilment, OrderStage } from "@converra/shared";
import { nextStage, stageApplies, waiting } from "./OrderBoard";

const stage = (id: string, status: OrderStage["status"]): OrderStage => ({
  id,
  name: id,
  status,
  deliveryOnly: id === "road",
});

describe("order board", () => {
  it("moves on past steps that do not apply", () => {
    const stages = [
      stage("new", "PENDING"),
      stage("road", "PENDING"),
      stage("cancelled", "CANCELLED"),
      stage("delivered", "COMPLETED"),
    ];
    const next = (at: number, fulfilment: Fulfilment | null) =>
      nextStage(stages, stages[at], fulfilment)?.id;
    expect(next(0, "delivery")).toBe("road");
    expect(next(0, null)).toBe("road");
    expect(next(0, "dine_in")).toBe("delivered");
    expect(next(0, "pickup")).toBe("delivered");
    expect(next(1, "delivery")).toBe("delivered");
    expect(next(3, "delivery")).toBeUndefined();
  });

  it("keeps delivery steps for orders that are delivered", () => {
    const road = stage("road", "PENDING");
    expect(stageApplies(road, "delivery")).toBe(true);
    expect(stageApplies(road, null)).toBe(true);
    expect(stageApplies(road, "pickup")).toBe(false);
    expect(stageApplies(road, "dine_in")).toBe(false);
    expect(stageApplies(stage("new", "PENDING"), "dine_in")).toBe(true);
  });

  it("says how long an order has waited", () => {
    const now = Date.parse("2026-01-03T12:00:00Z");
    expect(waiting("2026-01-03T11:59:30Z", now)).toBe("now");
    expect(waiting("2026-01-03T11:48:00Z", now)).toBe("12 min");
    expect(waiting("2026-01-03T09:00:00Z", now)).toBe("3 h");
    expect(waiting("2026-01-02T11:00:00Z", now)).toBe("1 day");
  });
});
