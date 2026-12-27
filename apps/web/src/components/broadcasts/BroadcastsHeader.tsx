import { ArrowLeft, Megaphone, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";

interface BroadcastsHeaderProps {
  workspaceName: string;
  showingDetail: boolean;
  onBack: () => void;
  onCreate: () => void;
}

/** Workspace-page toolbar aligned with Dashboard, Team, and Audit headers. */
export function BroadcastsHeader({
  workspaceName,
  showingDetail,
  onBack,
  onCreate,
}: BroadcastsHeaderProps) {
  const { t } = useTranslation();

  return (
    <header className="shrink-0 border-b border-[#d5eae5] bg-white px-4 py-3 dark:border-dark-border dark:bg-dark-secondary sm:px-6">
      <div className="flex min-h-10 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {showingDetail ? (
            <button
              type="button"
              onClick={onBack}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#cfe8e2] bg-white text-[#526762] transition-colors hover:bg-[#eaf5f2] hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 dark:border-dark-border dark:bg-dark-elevated dark:text-dark-text-secondary dark:hover:bg-dark-tertiary dark:hover:text-brand-300"
              aria-label={t(
                "broadcasts.backToBroadcasts",
                "Back to broadcasts",
              )}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#dcefeb] text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
              <Megaphone className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
          )}

          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold leading-none text-gray-900 dark:text-dark-text-primary">
              {showingDetail
                ? t("broadcasts.details", "Broadcast details")
                : "Broadcasts"}
            </h1>
            <p className="mt-1 truncate text-xs text-[#637571] dark:text-dark-text-secondary">
              {workspaceName} ·{" "}
              {showingDetail
                ? t(
                    "broadcasts.detailsSubtitle",
                    "delivery progress and recipient outcomes",
                  )
                : t(
                    "broadcasts.listSubtitle",
                    "scheduled outreach, paced safely by account",
                  )}
            </p>
          </div>
        </div>

        {!showingDetail && (
          <Button
            size="sm"
            onClick={onCreate}
            className="shrink-0 gap-2 brand-fill text-white shadow-sm"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">
              {t("broadcasts.newBroadcast", "New broadcast")}
            </span>
            <span className="sm:hidden">{t("broadcasts.new", "New")}</span>
          </Button>
        )}
      </div>
    </header>
  );
}
