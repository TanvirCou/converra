import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  InstagramMark,
  MessengerMark,
} from "@/components/connections/channel-icons";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/hooks/query-keys";
import { ApiRequestError, setCompanyId } from "@/lib/api/client";
import {
  channelFromMetaState,
  connectMetaPages,
  exchangeMetaLoginCode,
  type MetaLoginResult,
  workspaceFromMetaState,
} from "@/lib/api/meta-app";
import { cn } from "@/lib/utils";

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | ({ kind: "choose" } & MetaLoginResult)
  | { kind: "warning"; message: string };

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError && error.message) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

// Facebook's code works once. React's development double-mount would spend
// it twice, so the exchange is shared per code for the life of the page.
const exchanges = new Map<string, Promise<MetaLoginResult>>();

/**
 * Where Facebook sends the browser after "Continue with Facebook". Lists the
 * Pages (or their Instagram accounts) the user shared and connects the ones
 * they pick.
 */
export function MetaOAuthCallbackPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const code = params.get("code");
  const state = params.get("state");
  const facebookError =
    params.get("error_description") ?? params.get("error_message");
  const workspaceId = useMemo(
    () => (state ? workspaceFromMetaState(state) : null),
    [state],
  );
  const isInstagram =
    state !== null && channelFromMetaState(state) === "instagram";
  const Mark = isInstagram ? InstagramMark : MessengerMark;
  const markTile = isInstagram
    ? "bg-gradient-to-br from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white"
    : "bg-[#0084FF] text-white";
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const started = useRef(false);

  const backToSettings = () =>
    navigate(
      workspaceId ? `/w/${workspaceId}/settings/connections` : "/workspaces",
      { replace: true },
    );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (facebookError || params.get("error")) {
      setPhase({
        kind: "error",
        message:
          facebookError ??
          t("metaConnect.cancelled", "Facebook login was cancelled."),
      });
      return;
    }
    if (!code || !state || !workspaceId) {
      setPhase({
        kind: "error",
        message: t(
          "metaConnect.badLink",
          "This page was opened without a Facebook login. Start again from Settings.",
        ),
      });
      return;
    }
    setCompanyId(workspaceId);
    let exchange = exchanges.get(code);
    if (!exchange) {
      exchange = exchangeMetaLoginCode({ code, state });
      exchanges.set(code, exchange);
    }
    exchange.then(
      (result) => {
        setPhase({ kind: "choose", ...result });
        setSelected(
          new Set(
            result.pages.filter((page) => !page.connected).map((p) => p.id),
          ),
        );
      },
      (error) =>
        setPhase({
          kind: "error",
          message: errorMessage(
            error,
            t("metaConnect.exchangeFailed", "Could not read your Pages."),
          ),
        }),
    );
  }, [code, state, workspaceId, facebookError, params, t]);

  const connect = useMutation({
    mutationFn: () => {
      if (phase.kind !== "choose") throw new Error("Nothing to connect");
      return connectMetaPages({
        ticket: phase.ticket,
        pageIds: [...selected],
      });
    },
    onSuccess: ({ results, webhookWarning }) => {
      const ok = results.filter((result) => result.status === "connected");
      const failed = results.filter((result) => result.status === "error");
      if (ok.length > 0) {
        toast.success(
          isInstagram
            ? t("metaConnect.instagramConnected", {
                defaultValue: "{{count}} Instagram account(s) connected",
                count: ok.length,
              })
            : t("metaConnect.connected", {
                defaultValue: "{{count}} Page(s) connected",
                count: ok.length,
              }),
        );
      }
      for (const result of failed) {
        toast.error(
          t("metaConnect.pageFailed", {
            defaultValue: "{{name}}: {{error}}",
            name: result.name,
            error: result.error ?? "",
          }),
        );
      }
      void queryClient.invalidateQueries({
        queryKey: queryKeys.channelAccounts.all,
      });
      // Connected, but nothing will arrive until this is dealt with: it must
      // be read, not flash past in a toast.
      if (webhookWarning) {
        setPhase({ kind: "warning", message: webhookWarning });
        return;
      }
      backToSettings();
    },
    onError: (error) =>
      toast.error(
        errorMessage(
          error,
          t("metaConnect.connectFailed", "Could not connect the Pages."),
        ),
      ),
  });

  const toggle = (pageId: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });

  return (
    <div className="flex min-h-dvh items-start justify-center bg-[#f5f7f6] px-4 py-10 dark:bg-dark-bg sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-[#d5eae5] bg-white p-5 shadow-sm dark:border-dark-border dark:bg-dark-elevated sm:p-6">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl",
              markTile,
            )}
          >
            <Mark className="size-5" />
          </span>
          <div>
            <h1 className="text-base font-semibold text-slate-900 dark:text-dark-text-primary">
              {isInstagram
                ? t("metaConnect.instagramTitle", "Connect Instagram")
                : t("metaConnect.title", "Connect Facebook Pages")}
            </h1>
            <p className="text-xs text-[#637571] dark:text-dark-text-secondary">
              {isInstagram
                ? t(
                    "metaConnect.instagramSubtitle",
                    "Direct messages to the accounts you pick will arrive in your inbox.",
                  )
                : t(
                    "metaConnect.subtitle",
                    "Messages to the Pages you pick will arrive in your inbox.",
                  )}
            </p>
          </div>
        </div>

        {phase.kind === "loading" && (
          <div className="mt-6 flex items-center gap-2 text-sm text-[#637571]">
            <Loader2 className="size-4 animate-spin" />
            {t("metaConnect.loading", "Reading your Pages from Facebook…")}
          </div>
        )}

        {(phase.kind === "error" || phase.kind === "warning") && (
          <div className="mt-6 space-y-4">
            <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">{phase.message}</span>
            </div>
            <Button className="w-full" onClick={backToSettings}>
              {t("metaConnect.back", "Back to Settings")}
            </Button>
          </div>
        )}

        {phase.kind === "choose" && (
          <div className="mt-6 space-y-4">
            {phase.pages.length === 0 ? (
              <p className="text-sm text-[#637571] dark:text-dark-text-secondary">
                {isInstagram && phase.pagesWithoutInstagram?.length
                  ? t("metaConnect.noInstagram", {
                      defaultValue:
                        "No Instagram account is linked to: {{pages}}. In the Instagram app, make the account professional and link it to the Page (Edit profile → Page), then log in again and tick both.",
                      pages: phase.pagesWithoutInstagram.join(", "),
                    })
                  : t(
                      "metaConnect.noPages",
                      "Facebook shared no Pages. Log in again and tick at least one Page, or check that you manage a Page.",
                    )}
              </p>
            ) : (
              <ul className="max-h-80 space-y-2 overflow-y-auto">
                {phase.pages.map((page) => (
                  <li key={page.id}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#d5eae5] p-3 hover:bg-[#f5f7f6] dark:border-dark-border dark:hover:bg-white/[0.03]">
                      <input
                        type="checkbox"
                        className="size-4 accent-brand-600"
                        checked={selected.has(page.id)}
                        onChange={() => toggle(page.id)}
                      />
                      {page.pictureUrl ? (
                        <img
                          src={page.pictureUrl}
                          alt=""
                          className="size-9 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span
                          className={cn(
                            "grid size-9 shrink-0 place-items-center rounded-full",
                            markTile,
                          )}
                        >
                          <Mark className="size-4" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-slate-900 dark:text-dark-text-primary">
                          {page.name}
                        </span>
                        {page.username && (
                          <span className="block truncate text-xs text-[#637571] dark:text-dark-text-secondary">
                            @{page.username}
                          </span>
                        )}
                        {page.connected && (
                          <span className="flex items-center gap-1 text-xs text-brand-700 dark:text-brand-300">
                            <CheckCircle2 className="size-3" />
                            {t(
                              "metaConnect.alreadyConnected",
                              "Already connected (tick to refresh)",
                            )}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={backToSettings}
                disabled={connect.isPending}
              >
                {t("metaConnect.cancel", "Cancel")}
              </Button>
              <Button
                className="flex-1 brand-fill text-white"
                onClick={() => connect.mutate()}
                disabled={selected.size === 0 || connect.isPending}
              >
                {connect.isPending && (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                )}
                {t("metaConnect.connect", {
                  defaultValue: "Connect {{count}}",
                  count: selected.size,
                })}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
