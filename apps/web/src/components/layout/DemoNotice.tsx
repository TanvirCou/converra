import { Link } from "react-router";
import {
  DEMO_SHOPS,
  type DemoShop,
  demoShop,
  openDemoShop,
} from "../../lib/demo";
import { cn } from "../../lib/utils";

const SHOPS = Object.entries(DEMO_SHOPS) as [DemoShop, string][];

/** Tells a visitor of the public demo what they are looking at. */
export function DemoNotice() {
  const current = demoShop();
  return (
    <div className="flex shrink-0 items-center justify-center gap-x-2 bg-brand-100 px-2 sm:gap-x-3 sm:px-3 py-1 text-xs font-medium text-brand-900 sm:text-sm dark:bg-brand-900/60 dark:text-brand-100">
      <fieldset className="flex shrink-0 items-center gap-0.5 rounded-full bg-white/70 p-0.5 dark:bg-black/25">
        <legend className="sr-only">Sample business</legend>
        {SHOPS.map(([shop, label]) => (
          <button
            key={shop}
            type="button"
            aria-pressed={shop === current}
            onClick={() => shop !== current && openDemoShop(shop)}
            className={cn(
              "min-h-7 whitespace-nowrap rounded-full px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600",
              shop === current
                ? "bg-brand-700 text-white"
                : "hover:bg-brand-200/70 dark:hover:bg-white/10",
            )}
          >
            {label}
          </button>
        ))}
      </fieldset>
      <span className="hidden md:inline">
        Demo with sample data. Refresh to start over.
      </span>
      <Link to="/" className="shrink-0 underline underline-offset-2">
        Website
      </Link>
    </div>
  );
}
