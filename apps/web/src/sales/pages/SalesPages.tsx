import type {
  BusinessListItem,
  DashboardKPIData,
  MapBusiness,
  MapClientConfig,
  MapEngine,
  MemberPermissions,
  OrderBoard as OrderBoardData,
  RestaurantProspect,
} from "@converra/shared";
import { MessageCircle } from "lucide-react";
import { type ComponentProps, useMemo } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import {
  FeatureGate,
  LoadError,
  Loading,
} from "@/components/billing/FeatureGate";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { IS_DEMO } from "@/lib/demo";
import { workspacePath } from "@/lib/workspace-routes";
import {
  useBusinessType,
  useCustomerWords,
  useSalesSettings,
} from "../business-type";
import { salesPath } from "../compat/paths";
import { toSalesPermissions } from "../compat/permissions";
import BusinessDetailClient from "../components/businesses/BusinessDetailClient";
import BusinessListClient from "../components/businesses/BusinessListClient";
import DashboardCharts from "../components/dashboard/DashboardCharts";
import { SetupGuide } from "../components/dashboard/SetupGuide";
import GeoapifyMapClient from "../components/maps/GeoapifyMapClient";
import GoogleMapClient from "../components/maps/GoogleMapClient";
import { OrderBell, useOrderBell } from "../components/orders/OrderBell";
import { OrderBoard } from "../components/orders/OrderBoard";
import OrderDetailClient from "../components/orders/OrderDetailClient";
import OrderListClient from "../components/orders/OrderListClient";
import { useOrderStages } from "../components/orders/OrderStage";
import ProductListClient from "../components/products/ProductListClient";
import { GoogleMapLogo, OpenStreetMapLogo } from "../components/ui/MapLogos";
import { PageHeader, useSales, WhenLoaded } from "./SalesLayout";

type Props<T extends (props: never) => unknown> = Parameters<T>[0];
type BusinessDetail = Props<typeof BusinessDetailClient>["business"];
type OrderRow = Props<typeof OrderListClient>["initialOrders"][number];
type OrderDetail = Props<typeof OrderDetailClient>["order"];
type ProductRow = Props<typeof ProductListClient>["initialProducts"][number];
type FilterOptions = Props<typeof BusinessListClient>["filterOptions"];

const ACTIVE = [{ isActive: true }];

function usePermissions() {
  const { can } = useWorkspace();
  return useMemo(() => toSalesPermissions(can), [can]);
}

export function SalesOverviewPage() {
  const kpis = useSales<DashboardKPIData>("getDashboardKPIs");
  const { activeWorkspace, can } = useWorkspace();
  const { data: settings } = useSalesSettings();
  const say = useCustomerWords();
  return (
    <WhenLoaded queries={{ kpis }}>
      {({ kpis: data }) => (
        <div className="space-y-6">
          <PageHeader title="Sales overview">
            {data.totalBusinesses.toLocaleString("en-US")}{" "}
            {say("client businesses")} and{" "}
            {data.totalOrders.toLocaleString("en-US")} orders.
          </PageHeader>
          {activeWorkspace && settings && can("can_manage_connections") && (
            <SetupGuide
              key={activeWorkspace.id}
              workspaceId={activeWorkspace.id}
              settings={settings}
              products={data.totalProducts}
              orders={data.totalOrders}
            />
          )}
          <DashboardCharts {...data} />
        </div>
      )}
    </WhenLoaded>
  );
}

export function BusinessesPage() {
  const say = useCustomerWords();
  const permissions = usePermissions();
  const businesses = useSales<BusinessListItem[]>("getBusinesses");
  const options = useSales<FilterOptions>("getBusinessFilterOptions");
  return (
    <WhenLoaded queries={{ businesses, options }}>
      {(data) => (
        <div className="space-y-6">
          <PageHeader title={say("Businesses")}>
            {say("Client accounts")} with their contacts, locations and order
            history.
          </PageHeader>
          <BusinessListClient
            initialBusinesses={data.businesses}
            filterOptions={data.options}
            userPermissions={permissions}
          />
        </div>
      )}
    </WhenLoaded>
  );
}

export function BusinessPage() {
  const { id = "" } = useParams();
  const { activeWorkspace } = useWorkspace();
  const permissions = usePermissions();
  const business = useSales<BusinessDetail>("getBusiness", [id]);
  const chat = useSales<{ contactId: string | null }>("getBusinessChat", [id]);
  return (
    <WhenLoaded queries={{ business }}>
      {(data) => (
        <div className="space-y-4">
          {chat.data?.contactId && activeWorkspace && (
            <div className="flex justify-end">
              <Button asChild>
                <Link
                  to={workspacePath(
                    activeWorkspace.id,
                    "chat",
                    chat.data.contactId,
                  )}
                >
                  <MessageCircle /> Open chat
                </Link>
              </Button>
            </div>
          )}
          <BusinessDetailClient
            business={data.business}
            userPermissions={permissions}
          />
        </div>
      )}
    </WhenLoaded>
  );
}

/** Rows an order form picks from; none for a member who may not see them. */
function useChoices<T>(name: string, permission: keyof MemberPermissions) {
  const { can } = useWorkspace();
  const enabled = can(permission);
  const query = useSales<T[]>(name, ACTIVE, { enabled });
  return { ...query, data: enabled ? query.data : [] } as typeof query;
}

export function OrdersPage() {
  const permissions = usePermissions();
  const orders = useSales<OrderRow[]>("getOrders");
  const businesses = useChoices<BusinessListItem>(
    "getBusinesses",
    "can_view_customers",
  );
  const products = useChoices<ProductRow>("getProducts", "can_view_products");
  return (
    <WhenLoaded queries={{ orders, businesses, products }}>
      {(data) => (
        <div className="space-y-6">
          <PageHeader title="Orders">
            Sales orders with their delivery and payment status.
          </PageHeader>
          <OrderListClient
            initialOrders={data.orders}
            businesses={data.businesses}
            products={data.products}
            userPermissions={permissions}
          />
        </div>
      )}
    </WhenLoaded>
  );
}

export function BoardPage() {
  const { can } = useWorkspace();
  const type = useBusinessType();
  const [rings, setRings] = useOrderBell();
  const board = useSales<OrderBoardData>("getOrderBoard", [], {
    refetchInterval: 10_000,
    // The bell also has to ring behind another tab.
    refetchIntervalInBackground: rings,
  });
  const stages = useOrderStages();
  return (
    <WhenLoaded queries={{ board, stages }}>
      {(data) => (
        <div className="space-y-6">
          <PageHeader title={type.board}>
            Orders still being worked on, the one due first on top. New ones
            appear here by themselves.
          </PageHeader>
          <OrderBell
            orders={data.board.orders}
            isOn={rings}
            onTurn={setRings}
          />
          <OrderBoard
            {...data}
            canMove={can("can_edit_orders")}
            canTakePayment={can("can_take_payments")}
          />
        </div>
      )}
    </WhenLoaded>
  );
}

export function OrderPage() {
  const { id = "" } = useParams();
  const permissions = usePermissions();
  const order = useSales<OrderDetail>("getOrder", [id]);
  const products = useChoices<ProductRow>("getProducts", "can_view_products");
  return (
    <WhenLoaded queries={{ order, products }}>
      {(data) => (
        <OrderDetailClient
          order={data.order}
          products={data.products}
          userPermissions={permissions}
        />
      )}
    </WhenLoaded>
  );
}

export function ProductsPage() {
  const permissions = usePermissions();
  const products = useSales<ProductRow[]>("getProducts");
  const { catalog } = useBusinessType();
  return (
    <WhenLoaded queries={{ products }}>
      {(data) => (
        <div className="space-y-6">
          <PageHeader title={catalog}>
            What you sell, with the prices new orders start from.
          </PageHeader>
          <ProductListClient
            initialProducts={data.products}
            userPermissions={permissions}
          />
        </div>
      )}
    </WhenLoaded>
  );
}

export function MapPage() {
  return (
    <FeatureGate feature="maps">
      <TerritoryMap />
    </FeatureGate>
  );
}

// The Google loader keeps the first key it was given for the life of the tab.
let loadedGoogleKey: string | null = null;

const MAP_QUERY = { refetchOnWindowFocus: false };
const PROSPECT_QUERY = {
  refetchOnWindowFocus: false,
  staleTime: Number.POSITIVE_INFINITY,
};
const DHAKA = [{ lat: 23.7405, lon: 90.3846, radiusMeters: 4000 }];

function TerritoryMap() {
  const say = useCustomerWords();
  const { engine } = useParams();
  const [search] = useSearchParams();
  const permissions = usePermissions();
  const { can } = useWorkspace();
  const config = useSales<MapClientConfig>("getMapClientConfig", [], MAP_QUERY);
  const map = useSales<{ businesses: MapBusiness[] }>(
    "getMapBusinesses",
    [],
    MAP_QUERY,
  );
  const options = useSales<FilterOptions>("getBusinessFilterOptions");
  // Prospects come from a provider that may be down; the map works without.
  const prospects = useSales<{ prospects: RestaurantProspect[] }>(
    "fetchLiveRestaurantProspects",
    DHAKA,
    PROSPECT_QUERY,
  );

  if (config.error && !config.data) {
    return (
      <LoadError message={config.error.message} onRetry={config.refetch} />
    );
  }
  if (!config.data || prospects.isLoading) return <Loading />;
  // The demo has no keys, only OpenStreetMap's own tiles.
  if ((engine !== "google" || IS_DEMO) && engine !== "geoapify") {
    return (
      <Navigate
        to={`${salesPath(`/dashboard/map/${config.data.defaultEngine}`)}?${search}`}
        replace
      />
    );
  }
  const { geoapifyKey, googleBrowserKey, googleMapId } = config.data;
  const apiKey = engine === "google" ? googleBrowserKey : geoapifyKey;

  return (
    <div className="space-y-6">
      <div className="map-page-header flex flex-wrap items-end gap-3">
        <PageHeader title="Territory map">
          {say("Clients")}, nearby prospects and routes.
        </PageHeader>
        {!IS_DEMO && <EngineSwitch engine={engine} />}
      </div>
      {!apiKey && !IS_DEMO ? (
        <div className="rounded-xl border glass-card p-8 text-center">
          <p className="text-sm">
            {engine === "google" ? "Google Map" : "Open Street Map"} needs an
            API key before this map can load.
          </p>
          {can("can_manage_connections") && (
            <Button asChild className="mt-4">
              <Link to={salesPath("/dashboard/settings")}>Add map keys</Link>
            </Button>
          )}
        </div>
      ) : (
        <WhenLoaded queries={{ map, options }}>
          {(data) => {
            const common = {
              initialBusinesses: data.map.businesses,
              initialProspects: prospects.data?.prospects ?? [],
              ...data.options,
              apiKey: apiKey ?? "",
              focusId: search.get("focus") ?? undefined,
              canAddBusiness: permissions.canAddBusiness,
              canEditBusiness: permissions.canEditBusiness,
            };
            if (engine === "geoapify") return <GeoapifyMapClient {...common} />;
            if (loadedGoogleKey && loadedGoogleKey !== apiKey) {
              return (
                <LoadError
                  message="This workspace uses another Google Map key. Reload the page to open its map."
                  onRetry={() => window.location.reload()}
                />
              );
            }
            loadedGoogleKey = common.apiKey;
            return (
              <GoogleMapClient
                {...common}
                mapId={googleMapId || "DEMO_MAP_ID"}
              />
            );
          }}
        </WhenLoaded>
      )}
    </div>
  );
}

function EngineSwitch({ engine }: { engine: MapEngine }) {
  const style = (active: boolean): ComponentProps<"a">["className"] =>
    `flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium ${active ? "brand-fill text-white" : "text-slate-500 dark:text-slate-400"}`;
  return (
    <div className="flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
      <Link
        to={salesPath("/dashboard/map/geoapify")}
        aria-current={engine === "geoapify"}
        className={style(engine === "geoapify")}
      >
        <OpenStreetMapLogo className="h-4 w-4 rounded bg-white" />
        Open Street Map
      </Link>
      <Link
        to={salesPath("/dashboard/map/google")}
        aria-current={engine === "google"}
        className={style(engine === "google")}
      >
        <GoogleMapLogo className="h-4 w-4 rounded bg-white" />
        Google Map
      </Link>
    </div>
  );
}
