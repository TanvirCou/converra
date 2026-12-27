import { Loader2, Plus, RefreshCw, Smartphone } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChannelAccountCard } from "@/components/connections/ChannelAccountCard";
import { ChannelPickerDialog } from "@/components/connections/ChannelPickerDialog";
import {
  type ChannelCatalogEntry,
  catalogEntryForAccount,
} from "@/components/connections/channel-catalog";
import { MessengerSetupDialog } from "@/components/connections/MessengerSetupDialog";
import { TelegramConnectDialog } from "@/components/connections/TelegramConnectDialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspace } from "@/contexts/workspace-context";
import {
  useChannelAccounts,
  useChannelProviderAvailability,
  useConnectTelegramBot,
  useDisconnectChannelAccount,
  usePauseChannelAccount,
  usePurgeChannelAccount,
  useRenameChannelAccount,
  useResumeChannelAccount,
} from "@/hooks/useChannelAccounts";
import { useWhatsAppConnections } from "@/hooks/useWhatsAppConnections";
import { useArchivedWhatsAppConnections } from "@/hooks/whatsapp/useArchivedWhatsAppConnections";
import type { MetaChannel } from "@/lib/api/meta-app";
import { getWorkspaceBillingUrl } from "@/lib/billing-url";
import { cn } from "@/lib/utils";
import { injectAnimationStyles, removeAnimationStyles } from "../animations";
import { ConnectionCard } from "../ConnectionCard";
import { EmptyConnectionsView } from "../EmptyConnectionsView";
import { AddConnectionDialog } from "./AddConnectionDialog";
import { ArchivedConnectionCard } from "./ArchivedConnectionCard";
import { GlobalErrorBanner } from "./GlobalErrorBanner";
import { getConnectionSetupStage } from "./setup-state";
import type { MultiConnectionPanelProps } from "./types";

function metaChannelOf(channel: string): MetaChannel {
  return channel === "instagram" ? "instagram" : "messenger";
}

/**
 * Multi-connection panel for managing multiple WhatsApp connections
 */
export function MultiConnectionPanel({
  className,
  compact = false,
  hideHeader = false,
}: MultiConnectionPanelProps) {
  const { t } = useTranslation();
  const { activeWorkspace } = useWorkspace();
  const billingUrl =
    activeWorkspace?.role === "owner"
      ? getWorkspaceBillingUrl(activeWorkspace.id)
      : null;

  const {
    connections,
    globalError,
    pendingConnection,
    clearPendingConnection,
    isLoading,
    isCreating,
    create,
    reconnect,
    disconnect,
    remove,
    rename,
    refresh,
    clearError,
    clearGlobalError,
    connectedCount,
    totalCount,
  } = useWhatsAppConnections();
  const {
    archivedConnections,
    relinkArchived,
    purgeArchived,
    relinkingId,
    purgingId,
  } = useArchivedWhatsAppConnections();

  // Channel accounts are the neutral, non-linked-device connections. They are
  // fetched alongside the WhatsApp list rather than replacing it: linked
  // device connections stay authoritative in their own table until the RFC's
  // legacy retirement phase.
  const { data: allChannelAccounts = [] } = useChannelAccounts();
  // An unlinked account stays only as the handle on its old conversations, so
  // it is listed with the archived numbers and not among the working ones.
  const [channelAccounts, archivedChannelAccounts] = useMemo(
    () => [
      allChannelAccounts.filter((account) => !account.archivedAt),
      allChannelAccounts.filter((account) => account.archivedAt),
    ],
    [allChannelAccounts],
  );
  const { data: providerAvailability, isLoading: isLoadingAvailability } =
    useChannelProviderAvailability();
  const connectTelegram = useConnectTelegramBot();
  const disconnectChannelAccount = useDisconnectChannelAccount();
  const purgeChannelAccount = usePurgeChannelAccount();
  const renameChannelAccount = useRenameChannelAccount();
  const pauseChannelAccount = usePauseChannelAccount();
  const resumeChannelAccount = useResumeChannelAccount();
  const [pausingAccountId, setPausingAccountId] = useState<string | null>(null);
  const [resumingAccountId, setResumingAccountId] = useState<string | null>(
    null,
  );
  const [renamingAccountId, setRenamingAccountId] = useState<string | null>(
    null,
  );

  const [pickerOpen, setPickerOpen] = useState(false);
  const [telegramOpen, setTelegramOpen] = useState(false);
  const [relinkingTelegram, setRelinkingTelegram] = useState<string | null>(
    null,
  );
  /** Which network the Meta setup dialog is open for. */
  const [metaSetup, setMetaSetup] = useState<MetaChannel | null>(null);
  const [connectedTelegramName, setConnectedTelegramName] = useState<
    string | null
  >(null);
  const [disconnectingAccountId, setDisconnectingAccountId] = useState<
    string | null
  >(null);
  const [purgingAccountId, setPurgingAccountId] = useState<string | null>(null);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [setupConnectionId, setSetupConnectionId] = useState<string | null>(
    null,
  );
  const [newConnectionName, setNewConnectionName] = useState("");
  const [editingConnection, setEditingConnection] = useState<string | null>(
    null,
  );
  const [editName, setEditName] = useState("");

  // Inject animation styles into document head
  useEffect(() => {
    injectAnimationStyles();
    return () => removeAnimationStyles();
  }, []);

  const setupConnection = setupConnectionId
    ? (connections.find((connection) => connection.id === setupConnectionId) ??
      null)
    : null;

  /** Start the WhatsApp linked-device flow (naming, then QR pairing). */
  const openWhatsAppSetup = useCallback(() => {
    clearGlobalError();
    clearPendingConnection();
    setSetupConnectionId(null);
    setNewConnectionName("");
    setShowAddDialog(true);
  }, [clearGlobalError, clearPendingConnection]);

  /** "Add connection" now asks which channel before starting any flow. */
  const openChannelPicker = useCallback(() => {
    clearGlobalError();
    setPickerOpen(true);
  }, [clearGlobalError]);

  /** `relinking` names the archived bot that is being brought back. */
  const openTelegramSetup = useCallback(
    (relinking: string | null = null) => {
      connectTelegram.reset();
      setConnectedTelegramName(null);
      setRelinkingTelegram(relinking);
      setTelegramOpen(true);
    },
    [connectTelegram],
  );

  const handleChannelSelected = useCallback(
    (entry: ChannelCatalogEntry) => {
      setPickerOpen(false);
      if (entry.provider === "whatsapp_linked_device") {
        openWhatsAppSetup();
        return;
      }
      if (entry.provider === "meta_cloud") {
        setMetaSetup(metaChannelOf(entry.channel));
        return;
      }
      if (entry.provider === "telegram_bot") {
        openTelegramSetup();
      }
    },
    [openTelegramSetup, openWhatsAppSetup],
  );

  // The header counts every channel, not just linked devices.
  const connectedChannelAccounts = channelAccounts.filter(
    (account) => account.status === "connected",
  ).length;
  const totalConnected = connectedCount + connectedChannelAccounts;
  const totalAccounts = totalCount + channelAccounts.length;
  const channelsInUse = new Set([
    ...(connections.length > 0 ? ["whatsapp"] : []),
    ...channelAccounts.map((account) => account.channel),
  ]).size;

  const connectedCounts = useMemo(() => {
    const counts: Record<string, number> = {
      whatsapp_linked_device: connections.length,
    };
    // Keyed like the picker's tiles. Keying by provider only matched where the
    // two happen to share a name (telegram_bot); Messenger's tile is
    // "messenger" while its provider is meta_cloud, so it always showed none.
    for (const account of channelAccounts) {
      const key =
        catalogEntryForAccount(account.channel, account.provider)?.key ??
        account.provider;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [channelAccounts, connections.length]);

  const closeSetup = useCallback(() => {
    setShowAddDialog(false);
    setSetupConnectionId(null);
    setNewConnectionName("");
  }, []);

  // Keep the dialog open between naming and QR pairing.
  const handleAddConnection = useCallback(async () => {
    try {
      const created = await create(newConnectionName || undefined);
      setSetupConnectionId(created.id);
      setNewConnectionName("");
    } catch (_error) {
      // Error is handled by the hook
    }
  }, [create, newConnectionName]);

  const resumeSetup = useCallback((connectionId: string) => {
    setSetupConnectionId(connectionId);
    setShowAddDialog(true);
  }, []);

  const handleReconnect = useCallback(
    async (connectionId: string) => {
      resumeSetup(connectionId);
      try {
        await reconnect(connectionId);
      } catch (_error) {
        // Error is displayed in the setup dialog and connection card.
      }
    },
    [reconnect, resumeSetup],
  );

  const handleRelinkArchived = useCallback(
    async (connectionId: string) => {
      await relinkArchived(connectionId);
      setSetupConnectionId(connectionId);
      setShowAddDialog(true);
      await refresh();
    },
    [refresh, relinkArchived],
  );

  // Close shortly after the refreshed list confirms the connection.
  useEffect(() => {
    if (
      !showAddDialog ||
      getConnectionSetupStage(setupConnection) !== "connected"
    )
      return;
    const timer = window.setTimeout(closeSetup, 700);
    return () => window.clearTimeout(timer);
  }, [closeSetup, setupConnection?.status, showAddDialog]);

  // Handle rename connection
  const handleRename = useCallback(
    async (connectionId: string) => {
      if (editName.trim()) {
        await rename(connectionId, editName.trim());
        setEditingConnection(null);
        setEditName("");
      }
    },
    [rename, editName],
  );

  if (isLoading) {
    return (
      <div
        className={cn(
          "rounded-xl border border-[#d5eae5] bg-[#f8faf8] p-4 dark:border-white/[0.08] dark:bg-white/[0.025]",
          className,
        )}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 rounded-xl" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
          <Skeleton className="h-9 w-28 rounded-lg" />
        </div>
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  if (compact) {
    return (
      <div className={cn("flex items-center gap-2", className)}>
        <div className="flex items-center gap-1">
          <div
            className={cn(
              "w-2 h-2 rounded-full",
              connectedCount > 0
                ? "bg-brand-500"
                : "bg-gray-400 dark:bg-gray-500",
            )}
          />
          <span className="text-sm text-gray-600 dark:text-dark-text-secondary">
            {connectedCount}/{totalCount} connected
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        hideHeader
          ? ""
          : "rounded-2xl border glass-card p-6",
        className,
      )}
    >
      {/* Header - hidden when wrapped in SettingsCard */}
      {!hideHeader && (
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-brand-700/10 flex items-center justify-center">
              <Smartphone className="h-5 w-5 text-brand-700 dark:text-brand-300" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-dark-text-primary">
                {t("connections.panelTitle", "Connections")}
              </h2>
              <p className="text-sm text-gray-500 dark:text-dark-text-secondary">
                {totalConnected} of {totalAccounts} connections active
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => refresh()}>
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              onClick={openChannelPicker}
              disabled={isCreating}
             
            >
              {isCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Plus className="h-4 w-4 mr-1" />
                  {t("connections.addConnection", "Add Connection")}
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Workspace connection summary and actions. */}
      {hideHeader && totalAccounts > 0 && (
        <div className="mb-4 flex flex-col gap-3 rounded-xl border border-[#d5eae5] bg-[#f8faf8] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.025] sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-[#31534b] shadow-sm ring-1 ring-[#dceeea] dark:bg-white/[0.06] dark:text-[#c9d8d4] dark:ring-white/[0.08]">
              <Smartphone className="h-5 w-5" aria-hidden="true" />
              <span
                className={cn(
                  "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#f8faf8] dark:border-[#172623]",
                  connectedCount > 0 ? "bg-brand-500" : "bg-slate-400",
                )}
              />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#10211d] dark:text-[#eef8f6]">
                {totalConnected} active connection
                {totalConnected === 1 ? "" : "s"}
              </p>
              <p className="text-xs text-[#637571] dark:text-[#a9bab6]">
                {totalAccounts} account{totalAccounts === 1 ? "" : "s"} across{" "}
                {channelsInUse} channel{channelsInUse === 1 ? "" : "s"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refresh()}
              className="h-9 w-9 border-[#d5eae5] p-0 hover:border-brand-500 hover:text-brand-700 dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-brand-400/50 dark:hover:text-brand-300"
              aria-label={t("connections.refresh", "Refresh connections")}
              title={t("connections.refresh", "Refresh connections")}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              onClick={openChannelPicker}
              disabled={isCreating}
              className="h-9 gap-2 brand-fill px-3.5 font-semibold text-white"
            >
              {isCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              Add connection
            </Button>
          </div>
        </div>
      )}

      {/* Global Error Banner (e.g., max connections exceeded) */}
      {globalError && !showAddDialog && (
        <GlobalErrorBanner
          error={globalError}
          onDismiss={clearGlobalError}
          billingUrl={billingUrl}
        />
      )}

      {pickerOpen && (
        <ChannelPickerDialog
          availability={providerAvailability}
          isLoadingAvailability={isLoadingAvailability}
          connectedCounts={connectedCounts}
          onSelect={handleChannelSelected}
          onCancel={() => setPickerOpen(false)}
        />
      )}

      {(["messenger", "instagram"] as const).map((channel) => (
        <MessengerSetupDialog
          key={channel}
          channel={channel}
          open={metaSetup === channel}
          onOpenChange={(open) => setMetaSetup(open ? channel : null)}
          connectedPageCount={
            channelAccounts.filter(
              (account) =>
                account.provider === "meta_cloud" &&
                account.channel === channel &&
                account.status === "connected",
            ).length
          }
        />
      ))}

      {telegramOpen && (
        <TelegramConnectDialog
          relinking={relinkingTelegram}
          isConnecting={connectTelegram.isPending}
          error={
            connectTelegram.error
              ? ((connectTelegram.error as Error).message ??
                "Could not connect the bot")
              : null
          }
          connectedName={connectedTelegramName}
          onSubmit={(input) => {
            connectTelegram.mutate(input, {
              onSuccess: (account) => {
                setConnectedTelegramName(
                  account.displayName?.trim() || "Your Telegram bot",
                );
              },
            });
          }}
          onCancel={() => {
            setTelegramOpen(false);
            setConnectedTelegramName(null);
            connectTelegram.reset();
          }}
        />
      )}

      {/* Resumable naming and QR setup dialog. */}
      {showAddDialog && (
        <AddConnectionDialog
          errorContent={
            globalError ? (
              <GlobalErrorBanner
                error={globalError}
                billingUrl={billingUrl}
                onDismiss={() => {
                  clearGlobalError();
                  clearPendingConnection();
                }}
              />
            ) : pendingConnection?.error ? (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-400/20 dark:bg-red-400/[0.06] dark:text-red-300"
              >
                {pendingConnection.error}
              </p>
            ) : null
          }
          name={newConnectionName}
          onNameChange={setNewConnectionName}
          onSubmit={handleAddConnection}
          onCancel={closeSetup}
          isCreating={isCreating}
          connection={setupConnection}
          onReconnect={() => {
            if (setupConnectionId) {
              void handleReconnect(setupConnectionId);
            }
          }}
        />
      )}

      {/* Non-linked-device channel accounts, in the same list as WhatsApp. */}
      {channelAccounts.length > 0 && (
        <div className="mb-3 space-y-3">
          {channelAccounts.map((account) => (
            <ChannelAccountCard
              key={account.id}
              account={account}
              onOpenProviderSettings={
                account.provider === "meta_cloud"
                  ? () => setMetaSetup(metaChannelOf(account.channel))
                  : undefined
              }
              isDisconnecting={disconnectingAccountId === account.id}
              isRenaming={renamingAccountId === account.id}
              isPausing={pausingAccountId === account.id}
              isResuming={resumingAccountId === account.id}
              onPause={() => {
                setPausingAccountId(account.id);
                pauseChannelAccount.mutate(account.id, {
                  onSettled: () => setPausingAccountId(null),
                });
              }}
              onResume={() => {
                setResumingAccountId(account.id);
                resumeChannelAccount.mutate(account.id, {
                  onSettled: () => setResumingAccountId(null),
                });
              }}
              onRename={(displayName) => {
                setRenamingAccountId(account.id);
                renameChannelAccount.mutate(
                  { channelAccountId: account.id, displayName },
                  { onSettled: () => setRenamingAccountId(null) },
                );
              }}
              onDisconnect={() => {
                setDisconnectingAccountId(account.id);
                disconnectChannelAccount.mutate(account.id, {
                  onSettled: () => setDisconnectingAccountId(null),
                });
              }}
            />
          ))}
        </div>
      )}

      {/* Connections List */}
      {connections.length === 0 && channelAccounts.length === 0 ? (
        <EmptyConnectionsView
          onAdd={openChannelPicker}
          isCreating={isCreating}
        />
      ) : (
        <div className="space-y-3 overflow-visible">
          {connections.map((connection) => (
            <ConnectionCard
              key={connection.id}
              connection={connection}
              isEditing={editingConnection === connection.id}
              editName={editName}
              onEditNameChange={setEditName}
              onStartEdit={() => {
                setEditingConnection(connection.id);
                setEditName(connection.name);
              }}
              onCancelEdit={() => {
                setEditingConnection(null);
                setEditName("");
              }}
              onSaveEdit={() => handleRename(connection.id)}
              onReconnect={() => void handleReconnect(connection.id)}
              onViewQr={() => resumeSetup(connection.id)}
              onDisconnect={() => disconnect(connection.id)}
              onDelete={() => remove(connection.id)}
              onClearError={() => clearError(connection.id)}
            />
          ))}
        </div>
      )}

      {archivedConnections.length + archivedChannelAccounts.length > 0 && (
        <section className="mt-7 border-t border-stone-200/80 pt-5 dark:border-white/[0.08]">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-stone-800 dark:text-stone-200">
              {t("connections.archivedAccounts", "Archived accounts")}
            </h3>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              {t(
                "connections.archivedAccountsHint",
                "Link an account again to restore its original inbox, or permanently erase its retained data.",
              )}
            </p>
          </div>
          <div className="space-y-3">
            {archivedConnections.map((connection) => (
              <ArchivedConnectionCard
                key={connection.id}
                name={connection.name}
                detail={
                  connection.phoneNumber ||
                  "Identity retained for historical inbox"
                }
                icon={<Smartphone className="h-5 w-5" aria-hidden="true" />}
                isRelinking={relinkingId === connection.id}
                isPurging={purgingId === connection.id}
                onRelink={() => handleRelinkArchived(connection.id)}
                onPurge={async () => {
                  await purgeArchived(connection.id);
                }}
              />
            ))}
            {archivedChannelAccounts.map((account) => {
              const entry = catalogEntryForAccount(
                account.channel,
                account.provider,
              );
              const channelName = entry?.name ?? account.channel;
              const handle = account.username
                ? `@${account.username}`
                : account.externalAccountId;
              return (
                <ArchivedConnectionCard
                  key={account.id}
                  name={account.displayName?.trim() || channelName}
                  detail={[channelName, handle].filter(Boolean).join(" · ")}
                  icon={
                    entry ? (
                      <entry.Mark className="h-5 w-5" />
                    ) : (
                      <Smartphone className="h-5 w-5" aria-hidden="true" />
                    )
                  }
                  onRelink={
                    account.provider === "telegram_bot"
                      ? () => openTelegramSetup(handle ?? channelName)
                      : account.provider === "meta_cloud"
                        ? () => setMetaSetup(metaChannelOf(account.channel))
                        : undefined
                  }
                  isPurging={purgingAccountId === account.id}
                  onPurge={async () => {
                    setPurgingAccountId(account.id);
                    try {
                      await purgeChannelAccount.mutateAsync(account.id);
                    } finally {
                      setPurgingAccountId(null);
                    }
                  }}
                />
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
