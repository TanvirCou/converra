import type { SalesToday } from "@converra/shared";
import { useQuery } from "@tanstack/react-query";
import {
  Banknote,
  ClipboardList,
  Eye,
  EyeOff,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt, useSubscription } from "@/lib/api/billing";
import { workspacePath } from "@/lib/workspace-routes";
import { salesQuery } from "@/sales/api";
import ConfidentialSpoiler from "@/sales/components/ui/ConfidentialSpoiler";
import { StatCard } from "./StatCard";

/** The day's sales in a few numbers, each opening its own Sales page. */
export function SalesTodayCards() {
  const { t } = useTranslation();
  const { activeWorkspace, can } = useWorkspace();
  const plan = useSubscription(activeWorkspace?.id).data;
  // Somebody may be looking over the shoulder: amounts start hidden.
  const [revealed, setRevealed] = useState<string[]>([]);
  const enabled =
    can("can_view_sales_overview") && Boolean(plan?.features.includes("sales"));
  const { data, isError } = useQuery({
    queryKey: ["sales", activeWorkspace?.id, "getSalesToday"],
    queryFn: () => salesQuery<SalesToday>("getSalesToday"),
    enabled,
    refetchInterval: 60_000,
  });
  if (!activeWorkspace || !enabled) return null;

  const cards = [
    {
      page: "orders",
      icon: <Banknote className="h-5 w-5" />,
      label: t("dashboard.sales.soldToday", "Sales today"),
      shown: can("can_view_revenue"),
      value: data?.soldTodayBdt,
      isMoney: true,
      color: "green",
    },
    {
      page: "board",
      icon: <ClipboardList className="h-5 w-5" />,
      label: t("dashboard.sales.openOrders", "Open orders"),
      shown: true,
      value: data?.openOrders,
      color: "blue",
    },
    {
      page: "payments",
      icon: <Wallet className="h-5 w-5" />,
      label: t("dashboard.sales.due", "Customers owe"),
      shown: can("can_view_revenue"),
      value: data?.dueBdt,
      isMoney: true,
      color: "orange",
    },
    {
      page: "ai-orders",
      icon: <Sparkles className="h-5 w-5" />,
      label: t("dashboard.sales.aiOrders", "AI orders to approve"),
      shown: can("can_add_orders"),
      value: data?.aiOrders,
      color: "yellow",
    },
  ] as const;
  const shownCards = cards.filter((card) => card.shown);
  const amounts = shownCards.flatMap((card) =>
    "isMoney" in card ? [card.page] : [],
  );
  const allRevealed = amounts.every((page) => revealed.includes(page));

  return (
    <section aria-labelledby="sales-today-title">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2
            id="sales-today-title"
            className="text-sm font-semibold text-[#203b35] dark:text-dark-text-primary"
          >
            {t("dashboard.sales.title", "Sales")}
          </h2>
          <p className="mt-0.5 text-xs text-[#6f827e] dark:text-dark-text-secondary">
            {t(
              "dashboard.sales.hint",
              "Where sales stand now. Open one for more.",
            )}
          </p>
        </div>
        {amounts.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRevealed(allRevealed ? [] : [...amounts])}
          >
            {allRevealed ? <EyeOff /> : <Eye />}
            {allRevealed
              ? t("dashboard.sales.hideAmounts", "Hide amounts")
              : t("dashboard.sales.showAmounts", "Show amounts")}
          </Button>
        )}
      </div>
      {isError && !data ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-5 text-center text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
        >
          {t(
            "dashboard.sales.loadFailed",
            "We couldn’t load the sales numbers. Please try again shortly.",
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {shownCards.map(({ page, value, shown, ...card }) => (
            <StatCard
              key={page}
              icon={card.icon}
              label={
                // The link covers the whole card.
                <Link
                  to={workspacePath(activeWorkspace.id, "sales", page)}
                  className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand-500"
                >
                  {card.label}
                </Link>
              }
              color={card.color}
              value={
                "isMoney" in card && value != null ? (
                  // Kept out of the link: pressing it shows the amount, and
                  // Chrome paints no spoiler inside links.
                  <span className="relative z-10 inline-block">
                    <ConfidentialSpoiler
                      hidden={!revealed.includes(page)}
                      onToggle={() =>
                        setRevealed((pages) =>
                          pages.includes(page)
                            ? pages.filter((other) => other !== page)
                            : [...pages, page],
                        )
                      }
                      accentColor="#469d89"
                    >
                      {formatBdt(value)}
                    </ConfidentialSpoiler>
                  </span>
                ) : (
                  (value ?? undefined)
                )
              }
              isLoading={!data}
            />
          ))}
        </div>
      )}
    </section>
  );
}
