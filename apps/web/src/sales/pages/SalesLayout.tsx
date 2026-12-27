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
  FileSpreadsheet,
  LayoutDashboard,
  MapPinned,
  Package,
  ReceiptText,
  SlidersHorizontal,
  SquareKanban,
  Wallet,
} from "lucide-react";
import { type ReactNode, Suspense } from "react";
import { NavLink, Outlet } from "react-router";
import {
  FeatureGate,
  LoadError,
  Loading,
} from "@/components/billing/FeatureGate";
import { useWorkspace } from "@/contexts/workspace-context";
import { useSubscription } from "@/lib/api/billing";
import { workspacePath } from "@/lib/workspace-routes";
import { salesQuery } from "@/sales/api";
import { useBusinessType } from "@/sales/business-type";
import "../sales.css";

const TABS: Array<{
  path: string;
  label: string;
  icon: typeof Package;
  permission: keyof MemberPermissions;
}> = [
  {
    path: "",
    label: "Overview",
    icon: LayoutDashboard,
    permission: "can_view_sales",
  },
  {
    path: "businesses",
    label: "Businesses",
    icon: Building2,
    permission: "can_view_sales",
  },
  {
    path: "orders",
    label: "Orders",
    icon: ReceiptText,
    permission: "can_view_sales",
  },
  {
    path: "ai-orders",
    label: "AI orders",
    icon: Bot,
    permission: "can_manage_orders",
  },
  {
    path: "board",
    label: "Open orders",
    icon: SquareKanban,
    permission: "can_view_sales",
  },
  {
    path: "deliveries",
    label: "Deliveries",
    icon: Bike,
    permission: "can_manage_orders",
  },
  {
    path: "payments",
    label: "Payments",
    icon: Wallet,
    permission: "can_view_revenue",
  },
  {
    path: "products",
    label: "Products",
    icon: Package,
    permission: "can_view_sales",
  },
  {
    path: "stock",
    label: "Stock",
    icon: Boxes,
    permission: "can_view_sales",
  },
  { path: "map", label: "Map", icon: MapPinned, permission: "can_view_sales" },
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
];

/** Frame of every sales screen. The shell never scrolls, so this does. */
export function SalesLayout() {
  const { activeWorkspace, can } = useWorkspace();
  const type = useBusinessType();
  // This business's own words for a screen.
  const names: Record<string, string> = {
    board: type.board,
    products: type.catalog,
  };
  if (!activeWorkspace) return null;
  const base = workspacePath(activeWorkspace.id, "sales");

  return (
    <div className="flex h-full flex-col brand-canvas text-slate-900 dark:text-slate-100">
      <nav
        aria-label="Sales"
        className="scrollbar-none flex shrink-0 gap-1 overflow-x-auto border-b border-brand-200/70 brand-surface px-3 dark:border-slate-800"
      >
        {TABS.filter((tab) => can(tab.permission)).map((tab) => (
          <NavLink
            key={tab.label}
            to={tab.path ? `${base}/${tab.path}` : base}
            end={tab.path === ""}
            className={({ isActive }) =>
              `flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium ${
                isActive
                  ? "border-brand-600 text-brand-700 dark:text-brand-300"
                  : "border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`
            }
          >
            <tab.icon className="h-4 w-4" aria-hidden="true" />
            {names[tab.path] ?? tab.label}
            {tab.path === "ai-orders" && <WaitingOrders />}
            {tab.path === "stock" && <LowStock />}
          </NavLink>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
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

/** Shared by the tab and its page, so both show the same orders. */
export const useOrderDrafts = () =>
  useSales<OrderDraftList>("getOrderDrafts", [], { refetchInterval: 60_000 });

export const useStock = () =>
  useSales<StockOverview>("getStock", [], { staleTime: 30_000 });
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
      can("can_manage_orders") &&
      Boolean(plan?.features.includes("courier")),
    staleTime: 60_000,
  });
  return data?.ready ?? false;
}

const WaitingOrders = () => (
  <Count
    value={useOrderDrafts().data?.open.length ?? 0}
    meaning="waiting for approval"
  />
);
const LowStock = () => (
  <Count
    value={useStock().data?.counted.filter((p) => p.isLow).length ?? 0}
    meaning="running out"
  />
);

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
  options: {
    enabled?: boolean;
    staleTime?: number;
    refetchOnWindowFocus?: boolean;
    refetchInterval?: number;
  } = {},
) {
  const { activeWorkspace } = useWorkspace();
  return useQuery({
    queryKey: ["sales", activeWorkspace?.id, name, ...args],
    queryFn: () => salesQuery<T>(name, ...args),
    staleTime: 0,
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
