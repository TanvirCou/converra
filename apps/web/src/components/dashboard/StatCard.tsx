import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNumber } from "@/hooks/analytics";
import { cn } from "@/lib/utils";

/**
 * All supported accent colors for stat cards
 */
export type StatCardColor =
  | "green"
  | "blue"
  | "orange"
  | "yellow"
  | "purple"
  | "default";

/** One brand scale; only orange and yellow, which ask for attention, differ. */
const colorClasses: Record<StatCardColor, string> = {
  green:
    "bg-brand-200/70 text-brand-800 dark:bg-brand-500/20 dark:text-brand-200",
  blue: "bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300",
  orange:
    "bg-[#fff2df] text-[#a3601c] dark:bg-amber-950/40 dark:text-amber-300",
  yellow:
    "bg-[#fff8dd] text-[#8a6212] dark:bg-yellow-950/40 dark:text-yellow-300",
  purple:
    "bg-brand-100 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400",
  default:
    "bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300",
};

const accentClasses: Record<StatCardColor, string> = {
  green: "bg-brand-700",
  blue: "bg-brand-400",
  orange: "bg-[#d18b35]",
  yellow: "bg-[#c79a2e]",
  purple: "bg-brand-300",
  default: "bg-brand-500",
};

/**
 * Props for the overview variant (icon above label, with border)
 */
export interface StatCardOverviewProps {
  variant?: "overview";
  icon: ReactNode;
  label: ReactNode;
  /** A number is shortened (12.3K); anything else is shown as it is. */
  value?: ReactNode;
  isLoading: boolean;
  color?: StatCardColor;
}

/**
 * Props for the compact variant (icon inline with label, no border)
 */
export interface StatCardCompactProps {
  variant: "compact";
  icon: ReactNode;
  label: string;
  value: number;
  suffix?: string;
  detail?: string;
  color: Exclude<StatCardColor, "default">;
}

export type StatCardProps = StatCardOverviewProps | StatCardCompactProps;

/**
 * Unified stat card component supporting two variants:
 *
 * - `overview` (default): Icon above label, white background with border, loading state
 *   Used in DashboardStats for overview metrics
 *
 * - `compact`: Icon inline with label, gray background, optional suffix and detail
 *   Used in EngagementSection and ResolutionSection for metric grids
 */
export function StatCard(props: StatCardProps) {
  if (props.variant === "compact") {
    return <CompactStatCard {...props} />;
  }

  return <OverviewStatCard {...props} />;
}

/**
 * Overview variant - icon above label, with border and loading state
 */
function OverviewStatCard({
  icon,
  label,
  value,
  isLoading,
  color = "default",
}: StatCardOverviewProps) {
  return (
    <div className="group relative h-full overflow-hidden rounded-xl border border-brand-200/70 brand-surface p-4 shadow-[0_1px_1px_rgba(16,44,36,0.03)] transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-[#bdcbc8] hover:shadow-[0_8px_24px_rgba(16,44,36,0.08)] dark:border-dark-border dark:hover:border-[#435b55]">
      <span
        className={cn(
          "absolute inset-x-0 top-0 h-0.5 opacity-80",
          accentClasses[color],
        )}
      />
      <div
        className={cn(
          "mb-4 flex h-9 w-9 items-center justify-center rounded-xl",
          colorClasses[color],
        )}
      >
        {icon}
      </div>
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#798c88] dark:text-dark-text-secondary">
        {label}
      </p>
      {isLoading ? (
        <Skeleton className="mt-1.5 h-8 w-16" />
      ) : (
        <p className="mt-1 text-2xl font-semibold tracking-[-0.02em] text-[#203b35] tabular-nums dark:text-dark-text-primary">
          {typeof value === "number" ? formatNumber(value) : (value ?? "-")}
        </p>
      )}
    </div>
  );
}

/**
 * Compact variant - icon inline with label, no border
 */
function CompactStatCard({
  icon,
  label,
  value,
  suffix,
  detail,
  color,
}: StatCardCompactProps) {
  return (
    <div className="rounded-xl border border-[#ddeeea] bg-[#fafcfb] p-4 dark:border-dark-border dark:bg-dark-tertiary/60">
      <div className="mb-3 flex items-center gap-2.5">
        <div
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-lg",
            colorClasses[color],
          )}
        >
          {icon}
        </div>
        <span className="text-xs font-medium text-[#637571] dark:text-dark-text-secondary">
          {label}
        </span>
      </div>
      <p className="text-2xl font-semibold tracking-[-0.02em] text-[#203b35] tabular-nums dark:text-dark-text-primary">
        {formatNumber(value)}
        {suffix}
      </p>
      {detail && (
        <p className="mt-1 text-[11px] text-[#839692] dark:text-dark-text-secondary">
          {detail}
        </p>
      )}
    </div>
  );
}

export default StatCard;
