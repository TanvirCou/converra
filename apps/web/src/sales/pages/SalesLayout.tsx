import type {
  Deliveries,
  MemberPermissions,
  OrderDraftList,
  StockOverview,
} from "@converra/shared";
import { useQuery } from "@tanstack/react-query";
import {
  Bike,
  Bot,
  Boxes,
  Building2,
  ChevronDown,
  FileSpreadsheet,
  LayoutDashboard,
  MapPinned,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  SlidersHorizontal,
  SquareKanban,
  Wallet,
} from "lucide-react";
import { type ReactNode, Suspense, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation } from "react-router";
import {
  FeatureGate,
  LoadError,
  Loading,
} from "@/components/billing/FeatureGate";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useWorkspace } from "@/contexts/workspace-context";
import { useSubscription } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import { workspacePath } from "@/lib/workspace-routes";
import { salesQuery } from "@/sales/api";
import { useBusinessType, useCustomerWords } from "@/sales/business-type";
import "../sales.css";

interface SalesPage {
  path: string;
  label: string;
  icon: typeof Package;
  permission: keyof MemberPermissions;
}

const GROUPS: Array<{ name?: string; pages: SalesPage[] }> = [
  {
    pages: [
      {
        path: "",
        label: "Overview",
        icon: LayoutDashboard,
        permission: "can_view_sales_overview",
      },
    ],
  },
  {
    name: "Orders",
    pages: [
      {
        path: "board",
        label: "Open orders",
        icon: SquareKanban,
        permission: "can_view_orders",
      },
      {
        path: "orders",
        label: "Orders",
        icon: ReceiptText,
        permission: "can_view_orders",
      },
      {
        path: "ai-orders",
        label: "AI orders",
        icon: Bot,
        permission: "can_add_orders",
      },
      {
        path: "deliveries",
        label: "Deliveries",
        icon: Bike,
        permission: "can_deliver_orders",
      },
      {
        path: "payments",
        label: "Payments",
        icon: Wallet,
        permission: "can_view_revenue",
      },
    ],
  },
  {
    name: "Products",
    pages: [
      {
        path: "products",
        label: "Products",
        icon: Package,
        permission: "can_view_products",
      },
      {
        path: "stock",
        label: "Stock",
        icon: Boxes,
        permission: "can_view_products",
      },
    ],
  },
  {
    name: "Customers",
    pages: [
      {
        path: "businesses",
        label: "Businesses",
        icon: Building2,
        permission: "can_view_customers",
      },
      {
        path: "map",
        label: "Map",
        icon: MapPinned,
        permission: "can_view_customers",
      },
    ],
  },
  {
    name: "Manage",
    pages: [
      {
        path: "imports",
        label: "Import",
        icon: FileSpreadsheet,
        permission: "can_import_sales",
      },
      {
        path: "settings",
        label: "Settings",
        icon: SlidersHorizontal,
        permission: "can_manage_connections",
      },
    ],
  },
];

const COLLAPSED_KEY = "converra:sales-menu-collapsed";

/** One sales screen, for members who may open it. */
export function SalesScreen({
  path,
  children,
}: {
  path: string;
  children: ReactNode;
}) {
  const { can, activeWorkspace } = useWorkspace();
  const pages = GROUPS.flatMap((group) => group.pages);
  const allowed = (page?: SalesPage) => page && can(page.permission);
  if (allowed(pages.find((page) => page.path === path))) return children;
  const first = pages.find(allowed);
  // "Sales" in the main menu leads to whatever this member may see.
  if (path === "" && first && activeWorkspace) {
    return (
      <Navigate
        to={workspacePath(activeWorkspace.id, "sales", first.path)}
        replace
      />
    );
  }
  return (
    <p className="py-16 text-center text-sm">
      You do not have access to this page. The workspace owner can give it in
      Team.
    </p>
  );
}

/** Frame of every sales screen. The shell never scrolls, so this does. */
export function SalesLayout() {
  const { activeWorkspace } = useWorkspace();
  if (!activeWorkspace) return null;

  return (
    <div className="flex h-full flex-col brand-canvas text-slate-900 lg:flex-row dark:text-slate-100">
      <SalesMenu base={workspacePath(activeWorkspace.id, "sales")} />
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-[1500px]">
          <FeatureGate feature="sales">
            <Suspense fallback={<Loading />}>
              <Outlet />
            </Suspense>
          </FeatureGate>
        </div>
      </div>
    </div>
  );
}

type PageGroup = (typeof GROUPS)[number];

/** The pages this member may open: a side menu, or a dropdown below `lg`. */
function SalesMenu({ base }: { base: string }) {
  const { can } = useWorkspace();
  const type = useBusinessType();
  const say = useCustomerWords();
  // This business's own words for a screen.
  const names: Record<string, string> = {
    board: type.board,
    products: type.catalog,
    businesses: say("Businesses"),
  };
  const groups = GROUPS.map((group) => ({
    ...group,
    pages: group.pages
      .filter((page) => can(page.permission))
      .map((page) => ({ ...page, label: names[page.path] ?? page.label })),
  })).filter((group) => group.pages.length > 0);

  return (
    <>
      <PhoneMenu base={base} groups={groups} />
      <SideMenu base={base} groups={groups} />
    </>
  );
}

function PhoneMenu({ base, groups }: { base: string; groups: PageGroup[] }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const section = pathname.slice(base.length + 1).split("/")[0];
  const current = groups
    .flatMap((group) => group.pages)
    .find((page) => page.path === section);
  const Icon = current?.icon ?? LayoutDashboard;

  return (
    <nav
      aria-label="Sales"
      className="shrink-0 border-b border-brand-200/70 brand-surface px-4 py-2 lg:hidden dark:border-slate-800"
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="flex h-11 w-full items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold sm:max-w-sm dark:border-slate-700 dark:bg-slate-900">
          <Icon
            className="h-4 w-4 shrink-0 text-brand-700 dark:text-brand-300"
            aria-hidden="true"
          />
          {current?.label ?? "Sales"}
          <span className="sr-only">, open the sales menu</span>
          <span className="ml-auto flex items-center gap-2">
            <NeedsAttention />
            <ChevronDown
              className={cn(
                "h-4 w-4 text-slate-500 transition-transform dark:text-slate-400",
                open && "rotate-180",
              )}
              aria-hidden="true"
            />
          </span>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={8}
          className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) space-y-3 overflow-y-auto p-2 lg:hidden"
        >
          <PageLinks
            base={base}
            groups={groups}
            onPick={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>
    </nav>
  );
}

function SideMenu({ base, groups }: { base: string; groups: PageGroup[] }) {
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(COLLAPSED_KEY) === "true",
  );
  const toggle = () => {
    localStorage.setItem(COLLAPSED_KEY, String(!collapsed));
    setCollapsed(!collapsed);
  };
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <nav
      aria-label="Sales"
      className={cn(
        "scrollbar-none hidden shrink-0 flex-col gap-3 overflow-y-auto overflow-x-hidden border-r border-brand-200/70 brand-surface px-3 py-4 lg:flex dark:border-slate-800",
        collapsed ? "w-16" : "w-52",
      )}
    >
      <div
        className={cn(
          "flex items-center",
          collapsed ? "justify-center" : "justify-between pl-2.5",
        )}
      >
        {!collapsed && <p className="text-lg font-semibold">Sales</p>}
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? "Expand menu" : "Collapse menu"}
          title={collapsed ? "Expand menu" : "Collapse menu"}
          className="flex size-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-brand-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-white"
        >
          <ToggleIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <PageLinks base={base} groups={groups} collapsed={collapsed} />
    </nav>
  );
}

function PageLinks({
  base,
  groups,
  collapsed = false,
  onPick,
}: {
  base: string;
  groups: PageGroup[];
  collapsed?: boolean;
  onPick?: () => void;
}) {
  return groups.map((group) => (
    <div
      key={group.name ?? "main"}
      className={cn(
        "space-y-0.5",
        collapsed &&
          group.name &&
          "border-t border-brand-200/70 pt-3 dark:border-slate-800",
      )}
    >
      {group.name && !collapsed && (
        <p className="mb-1 px-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
          {group.name}
        </p>
      )}
      {group.pages.map((page) => (
        <NavLink
          key={page.path}
          to={page.path ? `${base}/${page.path}` : base}
          end={page.path === ""}
          title={collapsed ? page.label : undefined}
          onClick={onPick}
          className={({ isActive }) =>
            cn(
              // Taller below `lg`, where it is touched.
              "relative flex items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm font-medium transition-colors lg:py-1.5",
              collapsed && "justify-center",
              isActive
                ? "bg-brand-100 text-brand-700 dark:bg-brand-400/15 dark:text-brand-300"
                : "text-slate-500 hover:bg-brand-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-white",
            )
          }
        >
          <page.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className={cn(collapsed && "sr-only")}>{page.label}</span>
          <span
            className={cn(
              "flex",
              collapsed ? "absolute -top-0.5 right-0" : "ml-auto",
            )}
          >
            {page.path === "ai-orders" && <WaitingOrders />}
            {page.path === "stock" && <LowStock />}
          </span>
        </NavLink>
      ))}
    </div>
  ));
}

/** Shared by the tab and its page, so both show the same orders. */
export const useOrderDrafts = (enabled = true) =>
  useSales<OrderDraftList>("getOrderDrafts", [], {
    enabled,
    refetchInterval: 60_000,
  });

export const useStock = (enabled = true) =>
  useSales<StockOverview>("getStock", [], { enabled, staleTime: 30_000 });
/** Riders change these from their phones. */
export const useDeliveries = (enabled = true) =>
  useSales<Deliveries>("getDeliveries", [], {
    enabled,
    refetchInterval: 20_000,
  });

/** Whether orders can go out with this workspace's courier account. */
export function useCourierReady(enabled = true) {
  const { activeWorkspace, can } = useWorkspace();
  const { data: plan } = useSubscription(activeWorkspace?.id);
  const { data } = useSales<{ ready: boolean }>("getCourierReady", [], {
    enabled:
      enabled &&
      can("can_deliver_orders") &&
      Boolean(plan?.features.includes("courier")),
    staleTime: 60_000,
  });
  return data?.ready ?? false;
}

const useWaitingOrders = (enabled?: boolean) =>
  useOrderDrafts(enabled).data?.open.length ?? 0;
const useLowStock = (enabled?: boolean) =>
  useStock(enabled).data?.counted.filter((p) => p.isLow).length ?? 0;

const WaitingOrders = () => (
  <Count value={useWaitingOrders()} meaning="waiting for approval" />
);
const LowStock = () => <Count value={useLowStock()} meaning="running out" />;

/** The counts inside the closed phone menu, added up. */
function NeedsAttention() {
  const { can } = useWorkspace();
  const waiting = useWaitingOrders(can("can_add_orders"));
  const low = useLowStock(can("can_view_products"));
  return <Count value={waiting + low} meaning="need attention" />;
}

function Count({ value, meaning }: { value: number; meaning: string }) {
  if (value === 0) return null;
  return (
    <span className="brand-fill rounded-full px-1.5 text-xs font-semibold tabular-nums text-white">
      {value}
      <span className="sr-only"> {meaning}</span>
    </span>
  );
}

export function PageHeader({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <header className="map-page-header flex-1 rounded-2xl border border-brand-200/70 brand-surface px-5 py-4 dark:border-slate-800">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        {children}
      </p>
    </header>
  );
}

/** Data of one sales screen, kept apart per workspace. */
export function useSales<T>(
  name: string,
  args: unknown[] = [],
  {
    keepPrevious,
    ...options
  }: {
    enabled?: boolean;
    staleTime?: number;
    refetchOnWindowFocus?: boolean;
    refetchInterval?: number;
    refetchIntervalInBackground?: boolean;
    /** Leave the last answer up while other arguments load. */
    keepPrevious?: boolean;
  } = {},
) {
  const { activeWorkspace } = useWorkspace();
  return useQuery({
    queryKey: ["sales", activeWorkspace?.id, name, ...args],
    queryFn: () => salesQuery<T>(name, ...args),
    staleTime: 0,
    // Never the last answer of another workspace.
    placeholderData: (last, query) =>
      keepPrevious && query?.queryKey[1] === activeWorkspace?.id
        ? last
        : undefined,
    ...options,
  });
}

type Queries = Record<string, ReturnType<typeof useSales<unknown>>>;
type Loaded<Q extends Queries> = {
  [K in keyof Q]: NonNullable<Q[K]["data"]>;
};

/** Render once every query has answered. */
export function WhenLoaded<Q extends Queries>({
  queries,
  children,
}: {
  queries: Q;
  children: (data: Loaded<Q>) => ReactNode;
}) {
  const all = Object.values(queries);
  // Keep showing what is there when only a background refresh failed.
  const failed = all.find((query) => query.error && query.data === undefined);
  if (failed?.error) {
    return (
      <LoadError
        message={failed.error.message}
        onRetry={() => all.map((query) => query.refetch())}
      />
    );
  }
  if (all.some((query) => query.data === undefined)) return <Loading />;
  return children(
    Object.fromEntries(
      Object.entries(queries).map(([key, query]) => [key, query.data]),
    ) as Loaded<Q>,
  );
}
