import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { StateBadge } from "../../components/billing/StateBadge";
import {
  type AccessState,
  formatBdt,
  type PlatformOverview,
  platformApi,
} from "../../lib/api/billing";
import { card, Failed, Loading, muted } from "./shared";

type Month = PlatformOverview["months"][number];

const monthName = (month: string, style: "short" | "long") =>
  new Date(`${month.slice(0, 7)}-15T00:00:00Z`).toLocaleDateString("en-GB", {
    month: style,
    ...(style === "long" && { year: "numeric" }),
    timeZone: "UTC",
  });

export function Overview() {
  const { data, error } = useQuery({
    queryKey: ["platform", "overview"],
    queryFn: platformApi.overview,
  });
  if (error) return <Failed message={error.message} />;
  if (!data) return <Loading />;
  const tiles: [string, string, string][] = [
    [
      "Received in 30 days",
      formatBdt(data.receivedLast30DaysBdt),
      "/admin/payments",
    ],
    [
      "Expected each month",
      formatBdt(data.monthlyRecurringBdt),
      "/admin/plans",
    ],
    ["Workspaces", String(data.companies), "/admin/workspaces"],
    ["Users", String(data.users), "/admin/users"],
  ];
  const most = Math.max(1, ...data.plans.map((plan) => plan.workspaces));

  return (
    <>
      {(data.pendingPayments > 0 || data.newMessages > 0) && (
        <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-2xl bg-marigold-300/40 px-5 py-4 dark:bg-marigold-400/15">
          <span className="font-semibold">Waiting for you</span>
          {data.pendingPayments > 0 && (
            <Link to="/admin/payments" className="underline underline-offset-4">
              {data.pendingPayments}{" "}
              {data.pendingPayments === 1 ? "payment" : "payments"} to check
            </Link>
          )}
          {data.newMessages > 0 && (
            <Link to="/admin/messages" className="underline underline-offset-4">
              {data.newMessages} new{" "}
              {data.newMessages === 1 ? "message" : "messages"}
            </Link>
          )}
        </div>
      )}

      <section
        aria-label="Totals"
        className="grid grid-cols-2 gap-4 xl:grid-cols-4"
      >
        {tiles.map(([label, value, to]) => (
          <Link
            key={label}
            to={to}
            className={`${card} transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600`}
          >
            <span className={`text-sm ${muted}`}>{label}</span>
            <span className="mt-1 block text-2xl font-semibold sm:text-3xl">
              {value}
            </span>
          </Link>
        ))}
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <MonthChart
          title="Money received by month"
          months={data.months}
          read={(month) => month.revenueBdt}
          format={formatBdt}
        />
        <MonthChart
          title="New workspaces by month"
          months={data.months}
          read={(month) => month.signups}
          format={(value) => value.toLocaleString("en-US")}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className={card}>
          <h2 className="font-semibold">Workspaces by plan</h2>
          <ul className="mt-4 space-y-3">
            {data.plans.map((plan) => (
              <li
                key={plan.name}
                className="grid grid-cols-[7rem_1fr_2.5rem] items-center gap-3 text-sm"
              >
                <span className="truncate">{plan.name}</span>
                <span
                  aria-hidden="true"
                  className="h-3.5 rounded-r bg-brand-600 dark:bg-brand-400"
                  style={{ width: `${(plan.workspaces / most) * 100}%` }}
                />
                <span className="text-right font-semibold tabular-nums">
                  {plan.workspaces}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className={card}>
          <h2 className="font-semibold">Workspaces by state</h2>
          <ul className="mt-4 space-y-2.5 text-sm">
            {(Object.keys(data.states) as AccessState[]).map((state) => (
              <li key={state} className="flex items-center justify-between">
                <StateBadge state={state} />
                <span className="font-semibold tabular-nums">
                  {data.states[state]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

/** Round up to 1, 2 or 5 times a power of ten, so the top line reads well. */
function niceTop(value: number): number {
  if (value <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(value));
  return (
    ([1, 2, 5, 10].find((step) => step * power >= value) as number) * power
  );
}

const W = 560;
const H = 220;
const LEFT = 58;
const BOTTOM = 26;
const TOP = 10;

function MonthChart({
  title,
  months,
  read,
  format,
}: {
  title: string;
  months: Month[];
  read: (month: Month) => number;
  format: (value: number) => string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceTop(Math.max(0, ...months.map(read)));
  const slot = (W - LEFT) / months.length;
  const bar = Math.min(24, slot - 8);
  const y = (value: number) => TOP + (H - TOP - BOTTOM) * (1 - value / top);
  const shown = active === null ? undefined : months[active];

  return (
    <section className={card}>
      <h2 className="font-semibold">{title}</h2>
      <p className={`mt-0.5 h-5 text-sm ${muted}`} aria-live="polite">
        {shown
          ? `${monthName(shown.month, "long")}: ${format(read(shown))}`
          : `${format(months.reduce((sum, month) => sum + read(month), 0))} in the last 12 months`}
      </p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: hover detail; the table below has every value */}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-3 w-full"
        role="img"
        aria-label={`${title}. The table below lists every month.`}
        onPointerLeave={() => setActive(null)}
      >
        {[0, 0.5, 1].map((part) => (
          <g key={part}>
            <line
              x1={LEFT}
              x2={W}
              y1={y(top * part)}
              y2={y(top * part)}
              className="stroke-brand-900/15 dark:stroke-white/15"
            />
            <text
              x={LEFT - 8}
              y={y(top * part) + 4}
              textAnchor="end"
              className="fill-slate-600 text-[12px] tabular-nums dark:fill-dark-text-secondary"
            >
              {format(top * part)}
            </text>
          </g>
        ))}
        {months.map((month, index) => {
          const value = read(month);
          const x = LEFT + index * slot + (slot - bar) / 2;
          const height = y(0) - y(value);
          const r = Math.min(4, height);
          return (
            <g key={month.month}>
              {value > 0 && (
                <path
                  d={`M${x},${y(0)} v${-(height - r)} q0,${-r} ${r},${-r} h${bar - 2 * r} q${r},0 ${r},${r} v${height - r} z`}
                  className={`fill-brand-600 transition-opacity dark:fill-brand-400 ${active !== null && active !== index ? "opacity-45" : ""}`}
                />
              )}
              <text
                x={x + bar / 2}
                y={H - 8}
                textAnchor="middle"
                className="fill-slate-600 text-[12px] dark:fill-dark-text-secondary"
              >
                {monthName(month.month, "short")}
              </text>
              <rect
                x={LEFT + index * slot}
                y={0}
                width={slot}
                height={H}
                fill="transparent"
                onPointerEnter={() => setActive(index)}
                onPointerDown={() => setActive(index)}
              />
            </g>
          );
        })}
      </svg>
      <details className="mt-2 text-sm">
        <summary className={`cursor-pointer ${muted}`}>Show as a table</summary>
        <table className="mt-2 w-full">
          <tbody>
            {months.map((month) => (
              <tr key={month.month}>
                <th scope="row" className="py-1 text-left font-normal">
                  {monthName(month.month, "long")}
                </th>
                <td className="py-1 text-right tabular-nums">
                  {format(read(month))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
