import { describe, expect, test } from "bun:test";
import { splitPhones } from "../components/ui/PhoneLink";
import { metersBetween, progressOnRoute } from "./route-progress";

// Two legs of about 1 km each: east, then north.
const route: [number, number][] = [
  [90.4, 23.8],
  [90.41, 23.8],
  [90.41, 23.81],
];

describe("progressOnRoute", () => {
  test("counts down as the driver moves along", () => {
    const start = progressOnRoute(route, route[0]);
    expect(start.share).toBeCloseTo(1);
    const half = progressOnRoute(route, [90.41, 23.8]);
    expect(half.share).toBeGreaterThan(0.45);
    expect(half.share).toBeLessThan(0.6);
    expect(progressOnRoute(route, route[2]).share).toBeCloseTo(0);
  });

  test("measures how far off the road someone is", () => {
    const { offRoute } = progressOnRoute(route, [90.405, 23.801]);
    expect(offRoute).toBeCloseTo(metersBetween([0, 0], [0, 0.001]), 0);
  });
});

describe("splitPhones", () => {
  test.each([
    ["01711-000111", ["01711000111"]],
    ["1711000111", ["01711000111"]],
    ["০১৭১১০০০১১১", ["01711000111"]],
    ["+8801711000111, 01811000222", ["+8801711000111", "01811000222"]],
    ["N/A", [null]],
  ])("%s", (text, dial) => {
    expect(splitPhones(text).map((part) => part.dial)).toEqual(dial);
  });
});
