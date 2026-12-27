import { Check, Minus } from "lucide-react";
import type { ReactNode } from "react";
import {
  type BillingCycle,
  FEATURE_LABELS,
  formatBdt,
  LIMIT_LABELS,
  type Plan,
  type PlanFeature,
  type PlanLimits,
} from "../../lib/api/billing";

const muted = "text-slate-600 dark:text-dark-text-secondary";
export const LIMIT_KEYS = Object.keys(LIMIT_LABELS) as Array<keyof PlanLimits>;
const FEATURES = Object.keys(FEATURE_LABELS) as PlanFeature[];

export const planPrice = (plan: Plan, cycle: BillingCycle) =>
  cycle === "yearly" ? plan.priceYearlyBdt : plan.priceMonthlyBdt;

/** The best whole-month saving any plan offers for paying yearly. */
function monthsFree(plans: Plan[]): number {
  return Math.max(
    0,
    ...plans.map((plan) =>
      Math.floor(12 - plan.priceYearlyBdt / plan.priceMonthlyBdt + 1e-9),
    ),
  );
}

export function CycleToggle({
  value,
  plans,
  onChange,
}: {
  value: BillingCycle;
  plans: Plan[];
  onChange: (value: BillingCycle) => void;
}) {
  const free = monthsFree(plans);
  return (
    <fieldset className="glass-card inline-flex rounded-xl border p-1">
      <legend className="sr-only">Billing period</legend>
      {(["monthly", "yearly"] as const).map((cycle) => (
        <button
          key={cycle}
          type="button"
          aria-pressed={value === cycle}
          onClick={() => onChange(cycle)}
          className={`rounded-lg px-4 py-2 font-semibold capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${value === cycle ? "brand-fill text-white" : "hover:bg-brand-600/10"}`}
        >
          {cycle}
          {cycle === "yearly" && free > 0 && (
            <span className="ml-1.5 font-normal normal-case">
              {free} {free === 1 ? "month" : "months"} free
            </span>
          )}
        </button>
      ))}
    </fieldset>
  );
}

/** The plans side by side, with the caller's own button under each. */
export function PlanCards({
  plans,
  cycle,
  currentCode,
  action,
}: {
  plans: Plan[];
  cycle: BillingCycle;
  currentCode?: string;
  action: (plan: Plan) => ReactNode;
}) {
  return (
    <div
      className={`grid items-start gap-5 ${plans.length > 2 ? "lg:grid-cols-3" : ""} ${plans.length > 1 ? "md:grid-cols-2" : "max-w-md"}`}
    >
      {plans.map((plan) => {
        const price = planPrice(plan, cycle);
        return (
          <article
            key={plan.code}
            className={`glass-card flex h-full flex-col rounded-3xl border p-6 sm:p-7 ${plan.isFeatured ? "ring-2 ring-brand-600 dark:ring-brand-400" : ""}`}
          >
            <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
              <h3 className="text-xl font-semibold">{plan.name}</h3>
              {plan.code === currentCode ? (
                <span className="rounded-full bg-marigold-300/50 px-2.5 py-0.5 text-sm font-semibold text-marigold-700 dark:bg-marigold-400/20 dark:text-marigold-300">
                  Your plan
                </span>
              ) : (
                plan.isFeatured && (
                  <span className="rounded-full brand-fill px-2.5 py-0.5 text-sm font-semibold text-white">
                    Recommended
                  </span>
                )
              )}
            </div>
            <p className={`mt-2 min-h-12 ${muted}`}>{plan.description}</p>
            <p className="mt-5 text-4xl font-semibold tabular-nums tracking-tight">
              {formatBdt(price)}
            </p>
            <p className={`mt-1 ${muted}`}>
              {cycle === "yearly"
                ? `a year, about ${formatBdt(Math.round(price / 12))} a month`
                : "a month"}
            </p>
            <div className="mt-6">{action(plan)}</div>
            <dl className="mt-6 space-y-2 border-t border-brand-700/10 pt-5 dark:border-white/10">
              {LIMIT_KEYS.map((key) => (
                <div key={key} className="flex justify-between gap-3">
                  <dt className={muted}>
                    {key === "ordersPerMonth"
                      ? "Orders a month"
                      : LIMIT_LABELS[key]}
                  </dt>
                  <dd className="font-semibold tabular-nums">
                    {plan.limits[key]?.toLocaleString("en-US") ?? "Unlimited"}
                  </dd>
                </div>
              ))}
            </dl>
            <ul className="mt-5 space-y-2 border-t border-brand-700/10 pt-5 dark:border-white/10">
              {FEATURES.map((feature) => {
                const included = plan.features.includes(feature);
                const Icon = included ? Check : Minus;
                return (
                  <li
                    key={feature}
                    className={`flex items-center gap-2.5 ${included ? "" : muted}`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${included ? "text-brand-600 dark:text-brand-300" : ""}`}
                      aria-hidden="true"
                    />
                    {FEATURE_LABELS[feature]}
                    {!included && (
                      <span className="sr-only">(not included)</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </article>
        );
      })}
    </div>
  );
}
