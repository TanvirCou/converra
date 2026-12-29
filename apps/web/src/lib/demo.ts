/**
 * Whether this is the public demo (`bun run build:demo`). It runs without a
 * server: `src/demo` answers every API call from sample data in the browser.
 * The normal build has a different mode, so none of that code is in it.
 */
export const IS_DEMO = import.meta.env.MODE === "demo";

/** Where "Try live demo" leads. */
export const DEMO_START = "/dashboard";

/** The sample businesses a visitor can look at. The first one opens first. */
export const DEMO_SHOPS = {
  shop: "Online shop",
  distributor: "Distributor",
  food: "Online food",
} as const;
export type DemoShop = keyof typeof DEMO_SHOPS;

const CHOSEN = "converra-demo-shop";

/** Kept for this tab, so a refresh starts over in the same business. */
export function demoShop(): DemoShop {
  try {
    const chosen = sessionStorage.getItem(CHOSEN) ?? "";
    return chosen in DEMO_SHOPS ? (chosen as DemoShop) : "shop";
  } catch {
    return "shop"; // storage is blocked
  }
}

/** Loads the page again, because the data is read once at the start. */
export function openDemoShop(shop: DemoShop) {
  try {
    sessionStorage.setItem(CHOSEN, shop);
  } catch {
    return;
  }
  window.location.assign(DEMO_START);
}
