import type {
  AccessState,
  CheckoutStatus,
  PaymentStatus,
} from "@/lib/api/billing";

const good =
  "bg-brand-100/80 text-brand-800 dark:bg-brand-500/20 dark:text-brand-200";
const waiting =
  "bg-amber-100/80 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200";
const bad = "bg-red-100/80 text-red-800 dark:bg-red-500/20 dark:text-red-200";
const calm =
  "bg-slate-200/70 text-slate-700 dark:bg-white/10 dark:text-dark-text-secondary";

const STYLES = {
  trialing: [
    "Trial",
    "bg-blue-100/80 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200",
  ],
  active: ["Active", good],
  grace: ["Payment due", waiting],
  unpaid: ["No plan yet", waiting],
  expired: ["Read-only", bad],
  suspended: ["Suspended", bad],
  pending: ["Being checked", waiting],
  approved: ["Approved", good],
  rejected: ["Rejected", bad],
  started: ["Not finished", calm],
  paid: ["Paid", good],
  failed: ["Not paid", bad],
  abandoned: ["Abandoned", calm],
  review: ["Needs a decision", waiting],
} satisfies Record<
  | AccessState
  | PaymentStatus
  | Exclude<CheckoutStatus, "expired">
  | "abandoned",
  [string, string]
>;

export function StateBadge({ state }: { state: keyof typeof STYLES }) {
  const [label, style] = STYLES[state];
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${style}`}
    >
      {label}
    </span>
  );
}

/** A checkout that ran out is not a workspace that ran out. */
export function CheckoutBadge({ status }: { status: CheckoutStatus }) {
  return <StateBadge state={status === "expired" ? "abandoned" : status} />;
}

export function TestBadge() {
  return (
    <span
      title="Paid in PayStation's sandbox. No real money moved."
      className="inline-flex rounded-full bg-marigold-300/50 px-2 py-0.5 text-xs font-semibold text-marigold-700 dark:bg-marigold-400/20 dark:text-marigold-300"
    >
      Test
    </span>
  );
}
