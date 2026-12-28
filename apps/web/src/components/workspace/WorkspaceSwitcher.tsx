import { Check, ChevronsUpDown, Loader2, Plus, Search } from "lucide-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { useWorkspace } from "../../contexts/workspace-context";
import { useCreateCompany } from "../../hooks/useTeam";
import { useTrialLeft } from "../../lib/api/billing";
import { getWorkspaceBillingUrl } from "../../lib/billing-url";
import { cn } from "../../lib/utils";
import {
  resolveWorkspaceDestination,
  workspacePath,
} from "../../lib/workspace-routes";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { WorkspaceAvatar } from "./WorkspaceAvatar";

export { workspaceMonogram } from "./WorkspaceAvatar";

function roleLabel(role: "owner" | "admin" | "moderator" | "member") {
  return role === "admin"
    ? "Administrator"
    : `${role[0].toUpperCase()}${role.slice(1)}`;
}

export function WorkspaceSwitcher({
  compact = false,
  collapsed = false,
}: {
  compact?: boolean;
  collapsed?: boolean;
}) {
  const { t } = useTranslation();

  const {
    memberships,
    activeWorkspace,
    isSwitching,
    switchingTo,
    switchWorkspace,
    refreshWorkspaces,
  } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();
  const createWorkspace = useCreateCompany();
  const [open, setOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const { data: trialLeft } = useTrialLeft(createOpen);
  const [search, setSearch] = React.useState("");
  const [workspaceName, setWorkspaceName] = React.useState("");

  const visibleMemberships = memberships.filter((workspace) =>
    workspace.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );

  const handleSwitch = async (workspaceId: string) => {
    if (workspaceId === activeWorkspace?.id) {
      setOpen(false);
      return;
    }
    const target = memberships.find(
      (workspace) => workspace.id === workspaceId,
    );
    if (!target) return;
    setOpen(false);
    try {
      const membership = await switchWorkspace(workspaceId);
      const destination = resolveWorkspaceDestination(
        workspaceId,
        location.pathname,
        membership.permissions,
      );
      navigate(destination.path);
      toast.success(`Switched to ${membership.name}`);
      if (destination.wasRedirected) {
        toast.info(
          "This workspace opened in Inbox because the previous view is unavailable.",
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(
              "workspaces.switchFailed",
              t("workspaces.switchFailed", "Could not switch workspace"),
            ),
      );
    }
  };

  const handleCreate = () => {
    const name = workspaceName.trim();
    if (!name) return;
    createWorkspace.mutate(
      { name },
      {
        onSuccess: async (created) => {
          const refreshed = await refreshWorkspaces();
          const membership = refreshed.find((item) => item.id === created.id);
          if (membership) {
            await switchWorkspace(membership.id);
            setWorkspaceName("");
            setCreateOpen(false);
            toast.success(`${created.name} is ready`);
            const billingUrl = getWorkspaceBillingUrl(membership.id, {
              onboarding: true,
            });
            if (billingUrl) {
              window.location.assign(billingUrl);
              return;
            }
            if (trialLeft === false) {
              navigate(workspacePath(membership.id, "billing"));
              return;
            }
            navigate(
              resolveWorkspaceDestination(
                membership.id,
                location.pathname,
                membership.permissions,
              ).path,
            );
            return;
          }
          setWorkspaceName("");
          setCreateOpen(false);
          toast.success(`${created.name} is ready`);
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  if (!activeWorkspace) return null;

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={isSwitching}
            className={cn(
              "group relative flex items-center rounded-xl text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-300",
              collapsed
                ? "h-11 w-full justify-center p-1 hover:bg-white/10"
                : compact
                  ? "h-10 max-w-[210px] gap-2 px-2 hover:bg-white/10"
                  : "w-full gap-3 border border-white/10 bg-white/[0.06] p-2.5 hover:bg-white/10",
            )}
            aria-label={`Active workspace: ${activeWorkspace.name}. Switch workspace`}
            title={collapsed ? `Workspace: ${activeWorkspace.name}` : undefined}
          >
            <WorkspaceAvatar
              workspace={activeWorkspace}
              className="h-9 w-9 rounded-lg text-xs tracking-wide"
            />
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-white">
                  {isSwitching
                    ? `Switching to ${switchingTo?.name}…`
                    : activeWorkspace.name}
                </span>
                <span className="block truncate text-[11px] text-brand-200">
                  {roleLabel(activeWorkspace.role)}
                </span>
              </span>
            )}
            {isSwitching ? (
              <Loader2
                className={cn(
                  "h-4 w-4 shrink-0 animate-spin text-brand-300",
                  collapsed && "absolute bottom-0.5 right-0.5",
                )}
              />
            ) : (
              !collapsed && (
                <ChevronsUpDown className="h-4 w-4 shrink-0 text-brand-200" />
              )
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={8}
          className="w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border-[#d5eae5] p-2 shadow-2xl dark:border-dark-border"
        >
          <div className="px-2 pb-2 pt-1">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#637571]">
              {t("workspaces.switch", "Switch workspace")}
            </p>
          </div>
          {memberships.length >= 4 && (
            <div className="relative mb-2">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("workspaces.find", "Find a workspace")}
                className="h-9 rounded-lg pl-9"
              />
            </div>
          )}
          <div className="max-h-72 overflow-y-auto">
            {visibleMemberships.map((workspace) => (
              <button
                key={workspace.id}
                type="button"
                onClick={() => void handleSwitch(workspace.id)}
                disabled={workspace.status !== "active"}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-[#eaf4f2] disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-dark-tertiary"
              >
                <WorkspaceAvatar
                  workspace={workspace}
                  className="h-9 w-9 rounded-lg bg-[#eaf4f2] text-xs text-[#31534b] dark:bg-dark-tertiary dark:text-brand-200"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {workspace.name}
                  </span>
                  <span className="text-xs text-gray-500 dark:text-dark-text-secondary">
                    {roleLabel(workspace.role)}
                    {workspace.status !== "active" && " · Suspended"}
                  </span>
                </span>
                {workspace.id === activeWorkspace.id && (
                  <Check
                    className="h-4 w-4 text-brand-700 dark:text-brand-300"
                    aria-label={t("workspaces.active", "Active")}
                  />
                )}
              </button>
            ))}
          </div>
          <div className="mt-2 border-t border-[#d5eae5] pt-2 dark:border-dark-border">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setCreateOpen(true);
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-brand-700 hover:bg-[#dcefeb] dark:text-brand-300 dark:hover:bg-brand-400/10"
            >
              <Plus className="h-4 w-4" />
              {t("workspaces.create", "Create workspace")}
            </button>
          </div>
        </PopoverContent>
      </Popover>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="mx-4 w-[calc(100vw-2rem)] rounded-2xl sm:w-full">
          <DialogHeader>
            <DialogTitle>
              {t("workspaces.createAnother", "Create another workspace")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "workspaces.createHint",
                "Start a separate inbox with its own team, connections, and data.",
              )}
            </DialogDescription>
          </DialogHeader>
          <label className="space-y-2 text-sm font-medium">
            {t("settings.workspaceName", "Workspace name")}
            <Input
              autoFocus
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") handleCreate();
              }}
              placeholder={t("setup.namePlaceholder", "Northwind Support")}
              maxLength={100}
            />
          </label>
          {trialLeft === false && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              Your account has used its free trial. This workspace needs its own
              plan, and it is read-only until you pay for one.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleCreate}
              disabled={!workspaceName.trim() || createWorkspace.isPending}
              className="brand-fill text-white"
            >
              {createWorkspace.isPending ? "Creating…" : "Create workspace"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
