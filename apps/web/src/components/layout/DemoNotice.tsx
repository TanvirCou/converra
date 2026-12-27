import { Link } from "react-router";

/** Tells a visitor of the public demo what they are looking at. */
export function DemoNotice() {
  return (
    <p className="flex shrink-0 items-center justify-center gap-x-3 bg-brand-100 px-4 py-1.5 text-center text-xs font-medium text-brand-900 sm:text-sm dark:bg-brand-900/60 dark:text-brand-100">
      <span>Demo with sample data. Refresh to start over.</span>
      <Link to="/" className="shrink-0 underline underline-offset-2">
        Website
      </Link>
    </p>
  );
}
