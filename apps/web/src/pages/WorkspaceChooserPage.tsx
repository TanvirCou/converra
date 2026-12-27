import { ArrowRight, LogOut, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { BrandLogo } from "../components/brand/BrandLogo";
import { WorkspaceAvatar } from "../components/workspace/WorkspaceAvatar";
import { useAuth } from "../contexts/auth-context";
import { useWorkspace } from "../contexts/workspace-context";
import { usePlatformAdmin } from "../lib/api/billing";
import { workspacePath } from "../lib/workspace-routes";
import { ThemeButton } from "../site/SiteLayout";
import { useTranslation } from "react-i18next";

export function WorkspaceChooserPage() {
  const { t } = useTranslation();

  const navigate = useNavigate();
  const { logout, user } = useAuth();
  const { data: admin } = usePlatformAdmin(user?.id);
  const { memberships, switchWorkspace, isSwitching, switchingTo } =
    useWorkspace();

  const choose = async (workspaceId: string) => {
    try {
      await switchWorkspace(workspaceId);
      navigate(workspacePath(workspaceId), { replace: true });
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("workspaces.openFailed", "Could not open workspace"),
      );
    }
  };

  return (
    <main className="relative min-h-dvh overflow-hidden brand-canvas px-5 py-10 text-[#10211d] dark:text-dark-text-primary">
      <div className="relative mx-auto max-w-2xl">
        <div className="mb-10 flex items-center justify-between">
          <Link to="/" className="rounded-lg">
            <BrandLogo className="text-2xl" alt="Converra home" />
          </Link>
          <div className="flex items-center gap-1">
            <ThemeButton />
            <button
              type="button"
              onClick={() => void logout()}
              className="flex items-center gap-2 h-10 rounded-xl px-3 text-sm font-medium hover:bg-brand-600/10"
            >
              <LogOut className="h-4 w-4" /> {t("nav.signOut", "Sign out")}
            </button>
          </div>
        </div>

        <h1 className="text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
          {t("workspaces.whereWorking", "Where are you working today?")}
        </h1>
        <p className="mt-3 max-w-lg text-[#637571] dark:text-dark-text-secondary">
          {t(
            "workspaces.separateHint",
            "Each workspace keeps its conversations, team, and settings separate.",
          )}
        </p>

        <div className="mt-8 grid gap-3">
          {memberships.map((workspace) => (
            <button
              key={workspace.id}
              type="button"
              disabled={isSwitching || workspace.status !== "active"}
              onClick={() => void choose(workspace.id)}
              className="group flex items-center gap-4 rounded-2xl border glass-card p-4 text-left transition-all hover:-translate-y-0.5 hover:border-[#9bcabf] disabled:opacity-60"
            >
              <WorkspaceAvatar
                workspace={workspace}
                className="h-12 w-12 rounded-xl text-sm"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {switchingTo?.id === workspace.id
                    ? `Opening ${workspace.name}…`
                    : workspace.name}
                </span>
                <span className="mt-0.5 block text-sm capitalize text-[#637571] dark:text-dark-text-secondary">
                  {workspace.role}
                  {workspace.status !== "active" && ", suspended"}
                </span>
              </span>
              <ArrowRight className="h-5 w-5 text-[#9aaba7] transition-transform group-hover:translate-x-1 group-hover:text-brand-700" />
            </button>
          ))}
        </div>
        {admin?.isPlatformAdmin && (
          <Link
            to="/admin"
            className="mt-6 inline-flex items-center gap-2 font-semibold text-brand-700 underline-offset-4 hover:underline dark:text-brand-300"
          >
            <ShieldCheck className="h-5 w-5" />
            {t("nav.platformAdmin", "Super admin")}
          </Link>
        )}
      </div>
    </main>
  );
}
