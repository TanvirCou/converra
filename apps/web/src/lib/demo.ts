/**
 * Whether this is the public demo (`bun run build:demo`). It runs without a
 * server: `src/demo` answers every API call from sample data in the browser.
 * The normal build has a different mode, so none of that code is in it.
 */
export const IS_DEMO = import.meta.env.MODE === "demo";

/** Where "Try live demo" leads. */
export const DEMO_START = "/dashboard";
