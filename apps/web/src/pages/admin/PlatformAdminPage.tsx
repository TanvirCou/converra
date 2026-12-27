import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CreditCard,
  ExternalLink,
  History,
  LayoutDashboard,
  type LucideIcon,
  Mail,
  Menu,
  Settings,
  Tags,
  UsersRound,
  X,
} from "lucide-react";
import { type ComponentType, useEffect, useState } from "react";
import { Link, Navigate, NavLink, useParams } from "react-router";
import { BrandLogo } from "../../components/brand/BrandLogo";
import { useAuth } from "../../contexts/auth-context";
import {
  type PlatformOverview,
  platformApi,
  usePlatformAdmin,
} from "../../lib/api/billing";
import { ApiRequestError } from "../../lib/api/client";
import { ThemeButton } from "../../site/SiteLayout";
import { Activity } from "./Activity";
import { Messages } from "./Messages";
import { Overview } from "./Overview";
import { Payments } from "./Payments";
import { Plans } from "./Plans";
import { SettingsPanel } from "./SettingsPanel";
import { Failed, Loading } from "./shared";
import { TwoFactorGate } from "./TwoFactorGate";
import { Users } from "./Users";
import { Workspaces } from "./Workspaces";

const SECTIONS: {
  path: string;
  label: string;
  icon: LucideIcon;
  view: ComponentType;
  /** How many items in this section wait for the operator. */
  waiting?: (overview: PlatformOverview) => number;
}[] = [
  { path: "", label: "Overview", icon: LayoutDashboard, view: Overview },
  {
    path: "workspaces",
    label: "Workspaces",
    icon: Building2,
    view: Workspaces,
  },
  { path: "users", label: "Users", icon: UsersRound, view: Users },
  {
    path: "payments",
    label: "Payments",
    icon: CreditCard,
    view: Payments,
    waiting: (overview) => overview.pendingPayments,
  },
  { path: "plans", label: "Plans & pricing", icon: Tags, view: Plans },
  {
    path: "messages",
    label: "Messages",
    icon: Mail,
    view: Messages,
    waiting: (overview) => overview.newMessages,
  },
  {
    path: "settings",
    label: "Settings",
    icon: Settings,
    view: SettingsPanel,
  },
  { path: "activity", label: "Activity", icon: History, view: Activity },
];

/** Console for whoever runs this service, across every workspace. */
export function PlatformAdminPage() {
  const { user } = useAuth();
  const { section = "" } = useParams();
  const { data: me, isLoading, error } = usePlatformAdmin(user?.id);
  const queryClient = useQueryClient();
  const { data: overview, error: overviewError } = useQuery({
    queryKey: ["platform", "overview"],
    queryFn: platformApi.overview,
    enabled: me?.twoFactor === "ok",
    refetchInterval: 60_000,
  });
  // The code lasts some hours; ask again once the server does.
  useEffect(() => {
    if (
      overviewError instanceof ApiRequestError &&
      overviewError.code === "TWO_FACTOR_REQUIRED"
    ) {
      void queryClient.invalidateQueries({ queryKey: ["platform", "me"] });
    }
  }, [overviewError, queryClient]);
  const [menuOpen, setMenuOpen] = useState(false);
  const current = SECTIONS.find((item) => item.path === section);
  // biome-ignore lint/correctness/useExhaustiveDependencies: close on navigation
  useEffect(() => {
    setMenuOpen(false);
  }, [section]);
  useEffect(() => {
    document.title = `${current?.label ?? "Admin"} | Converra admin`;
    return () => {
      document.title = "Converra";
    };
  }, [current]);

  if (isLoading) return <Loading />;
  if (error) return <Failed message={error.message} />;
  if (!me?.isPlatformAdmin) return <Navigate to="/chat" replace />;
  if (me.twoFactor === "setup" || me.twoFactor === "code") {
    return <TwoFactorGate state={me.twoFactor} />;
  }
  if (!current) return <Navigate to="/admin" replace />;
  const View = current.view;

  return (
    <div className="flex h-dvh flex-col text-slate-900 brand-canvas lg:flex-row dark:text-dark-text-primary">
      <aside className="shrink-0 p-3 lg:w-64">
        <div className="glass flex h-full flex-col rounded-2xl p-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <Link to="/admin" className="rounded-lg">
              <BrandLogo className="text-xl" alt="Converra" />
              <span className="block text-sm">Super admin</span>
            </Link>
            <div className="flex">
              <ThemeButton />
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-controls="admin-menu"
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                onClick={() => setMenuOpen(!menuOpen)}
                className="grid h-10 w-10 place-items-center rounded-xl hover:bg-brand-600/10 lg:hidden"
              >
                {menuOpen ? <X /> : <Menu />}
              </button>
            </div>
          </div>
          <nav
            id="admin-menu"
            aria-label="Admin"
            className={`mt-4 flex-1 flex-col ${menuOpen ? "flex" : "hidden"} lg:flex`}
          >
            <ul className="space-y-1">
              {SECTIONS.map((item) => {
                const waiting = overview && item.waiting?.(overview);
                return (
                  <li key={item.path}>
                    <NavLink
                      end
                      to={item.path ? `/admin/${item.path}` : "/admin"}
                      className={({ isActive }) =>
                        `flex h-11 items-center gap-3 rounded-xl px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${isActive ? "brand-fill text-white" : "hover:bg-brand-600/10"}`
                      }
                    >
                      <item.icon className="h-[18px] w-[18px]" />
                      {item.label}
                      {Boolean(waiting) && (
                        <span className="ml-auto rounded-full bg-marigold-400 px-2 text-sm font-semibold tabular-nums text-slate-900">
                          {waiting}
                          <span className="sr-only"> waiting</span>
                        </span>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
            <div className="mt-auto space-y-1 border-t border-brand-700/10 pt-3 text-sm dark:border-white/10">
              <Link
                to="/workspaces"
                className="flex h-10 items-center gap-3 rounded-xl px-3 font-medium hover:bg-brand-600/10"
              >
                <Building2 className="h-4 w-4" /> My workspaces
              </Link>
              <Link
                to="/"
                className="flex h-10 items-center gap-3 rounded-xl px-3 font-medium hover:bg-brand-600/10"
              >
                <ExternalLink className="h-4 w-4" /> Public website
              </Link>
            </div>
          </nav>
        </div>
      </aside>
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-5 px-4 pb-10 pt-3 sm:px-6 lg:pt-6">
          <h1 className="text-2xl font-semibold tracking-tight">
            {current.label}
          </h1>
          <View />
        </div>
      </main>
    </div>
  );
}
