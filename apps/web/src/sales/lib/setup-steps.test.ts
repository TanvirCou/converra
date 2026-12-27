import { describe, expect, test } from "bun:test";
import { needsSetup, type SetupState, setupSteps } from "./setup-steps";

const empty: SetupState = {
  settings: { businessType: null, deliveryFees: [], bkashNumber: null },
  products: 0,
  orders: 0,
  connected: false,
};
const ready: SetupState = {
  settings: { businessType: "shop", deliveryFees: [], bkashNumber: "01711" },
  products: 1,
  orders: 1,
  connected: true,
};

describe("the setup guide", () => {
  test("a new workspace has everything ahead of it", () => {
    expect(setupSteps(empty).some((step) => step.done)).toBe(false);
    expect(needsSetup(empty)).toBe(true);
  });

  test("ends once every step is done", () => {
    expect(needsSetup(ready)).toBe(false);
    expect(needsSetup({ ...ready, connected: false })).toBe(true);
  });

  test("leaves a busy workspace alone", () => {
    expect(needsSetup({ ...ready, orders: 10, connected: false })).toBe(false);
  });

  test("speaks of a menu in a restaurant", () => {
    const [, products] = setupSteps({
      ...empty,
      settings: { ...empty.settings, businessType: "restaurant" },
    });
    expect(products.title).toBe("Add your menu");
  });
});
