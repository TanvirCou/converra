import {
  ArchiveRestore,
  Loader2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { useTranslation } from "react-i18next";

interface ArchivedConnectionCardProps {
  name: string;
  /** The number or handle; tells accounts with the same name apart. */
  detail: string;
  icon: ReactNode;
  /** Bring the account back with its inbox, or open the setup that does. */
  onRelink?: () => Promise<void> | void;
  onPurge: () => Promise<unknown>;
  isRelinking?: boolean;
  isPurging: boolean;
}

export function ArchivedConnectionCard({
  name,
  detail,
  icon,
  onRelink,
  onPurge,
  isRelinking = false,
  isPurging,
}: ArchivedConnectionCardProps) {
  const { t } = useTranslation();

  const [purgeOpen, setPurgeOpen] = useState(false);

  return (
    <div className="group relative overflow-hidden rounded-xl border border-stone-200/90 bg-stone-50/70 p-4 dark:border-white/[0.08] dark:bg-white/[0.025]">
      <div className="absolute inset-y-0 left-0 w-1 bg-stone-300 transition-colors group-hover:bg-brand-500 dark:bg-white/10" />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3 pl-1">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-stone-500 shadow-sm ring-1 ring-stone-200 dark:bg-white/[0.06] dark:text-stone-300 dark:ring-white/10">
            {icon}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                {name}
              </p>
              <span className="rounded-full bg-stone-200/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-stone-600 dark:bg-white/10 dark:text-stone-300">
                Archived
              </span>
            </div>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              {detail}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          {onRelink && (
            <Button
              variant="outline"
              size="sm"
              className="gap-2 border-brand-200 bg-white text-brand-800 hover:border-brand-400 hover:bg-brand-50 dark:border-brand-400/20 dark:bg-brand-400/[0.06] dark:text-brand-300"
              disabled={isRelinking || isPurging}
              onClick={() => void onRelink()}
            >
              {isRelinking ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArchiveRestore className="h-4 w-4" />
              )}
              Link again
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-9 w-9 p-0 text-stone-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/30 dark:hover:text-red-300"
            disabled={isRelinking || isPurging}
            onClick={() => setPurgeOpen(true)}
            aria-label={t("connections.permanentDeleteAria", {
              defaultValue: "Permanently delete {{name}}",
              name,
            })}
            title={t(
              "connections.permanentDeleteTitle",
              "Permanently delete inbox data",
            )}
          >
            {isPurging ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 border-t border-stone-200/70 pt-3 text-xs text-stone-500 dark:border-white/[0.06] dark:text-stone-400">
        <ShieldCheck className="h-3.5 w-3.5 text-brand-700 dark:text-brand-300" />
        {t(
          "connections.dataRetained",
          "Conversations, notes, and assignments are retained.",
        )}
      </div>

      <ConfirmationDialog
        open={purgeOpen}
        onOpenChange={setPurgeOpen}
        title={t("connections.permanentDeleteConfirmTitle", {
          defaultValue: "Permanently delete {{name}}?",
          name,
        })}
        description={t(
          "connections.permanentDeleteDescription",
          "This erases this account's conversations, messages, contacts, assignments, and notes. This cannot be undone.",
        )}
        confirmText={t(
          "connections.permanentDeleteConfirm",
          "Permanently delete data",
        )}
        isDestructive
        isLoading={isPurging}
        onConfirm={async () => {
          try {
            await onPurge();
            setPurgeOpen(false);
          } catch {
            // The failure is reported as a toast by the purge mutation. Keep
            // the dialog open so a retry is one click away, and never let the
            // rejection escape into an unhandled promise.
          }
        }}
      />
    </div>
  );
}
