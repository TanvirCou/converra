import type * as S from "@converra/shared";
import {
  API_BASE_URL,
  ApiRequestError,
  attemptTokenRefresh,
  getAccessToken,
  getCompanyId,
} from "@/lib/api/client";

export type {
  AutocompleteSuggestion,
  BusinessInput,
  CachedBusinessResolution,
  DistrictSalesItem,
  LocationSuggestion,
  MapBusiness,
  MonthlyTrendItem,
  OrderInput,
  OrderItemInput,
  OrderStatusBreakdown,
  ProductInput,
  RawImportRow,
  ResolvedImportRow,
  RestaurantProspect,
} from "@converra/shared";

export type OrderStatus = S.SalesOrderStatusValue;
export const OrderStatus = {
  PENDING: "PENDING",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
  RETURNED: "RETURNED",
  PARTIAL: "PARTIAL",
  UNKNOWN: "UNKNOWN",
} as const satisfies Record<OrderStatus, OrderStatus>;

async function post(name: string, args: unknown[]): Promise<Response> {
  const token = getAccessToken();
  const companyId = getCompanyId();
  return fetch(`${API_BASE_URL}/sales/actions/${name}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(companyId && { "X-Company-ID": companyId }),
    },
    // JSON has no undefined, and a hole must not shift the later arguments.
    body: JSON.stringify({ args: args.map((arg) => arg ?? null) }),
  });
}

async function request(name: string, args: unknown[]) {
  let response = await post(name, args);
  if (response.status === 401 && (await attemptTokenRefresh()) === "refreshed")
    response = await post(name, args);
  const body = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body };
}

function errorMessage(body: unknown): string {
  const { message, error } = (body ?? {}) as Record<string, unknown>;
  if (typeof message === "string" && message) return message;
  if (typeof error === "string" && error) return error;
  return "The server could not complete the request. Please try again.";
}

/** Load data for a page. Failures throw, so the query can show them. */
export async function salesQuery<T>(
  name: string,
  ...args: unknown[]
): Promise<T> {
  const { ok, status, body } = await request(name, args);
  if (!ok) {
    const code = (body as { code?: string } | null)?.code;
    throw new ApiRequestError(
      status,
      code ?? "SALES_ERROR",
      errorMessage(body),
    );
  }
  return body as T;
}

type Result<T = unknown> = S.SalesActionResult & T;

/**
 * Something the member asked for on a screen. It always settles with a result,
 * `{ success: false, error }` when refused, because the screens show that text.
 */
const action =
  <Args extends unknown[], T = unknown>(name: string) =>
  async (...args: Args): Promise<Result<T>> => {
    try {
      const { ok, body } = await request(name, args);
      if (ok) return body as Result<T>;
      return {
        ...(body as object),
        success: false,
        error: errorMessage(body),
      } as Result<T>;
    } catch {
      return {
        success: false,
        error: "Could not reach the server. Check your connection.",
      } as Result<T>;
    }
  };

type Id = [id: string];
type Ids = [ids: string[]];
type Deleted = { count?: number };

// ── Businesses ──────────────────────────────────────────────────────────────
export const geocodeAddressAction = action<
  [businessName: string, location: string],
  Omit<S.GeocodeAddressActionResult, "success" | "error">
>("geocodeAddressAction");
export const createBusiness = action<
  [S.BusinessInput],
  { businessId?: string; restored?: boolean; message?: string }
>("createBusiness");
export const updateBusiness =
  action<[id: string, S.BusinessInput]>("updateBusiness");
export const archiveBusiness = action<Id>("archiveBusiness");
export const restoreBusiness = action<Id>("restoreBusiness");
export const deleteBusiness = action<Id>("deleteBusiness");
export const bulkDeleteBusinesses = action<Ids, Deleted>(
  "bulkDeleteBusinesses",
);

/** Suggestions while typing: a failed lookup simply offers nothing. */
const suggest =
  <Args extends unknown[], T>(name: string) =>
  (...args: Args): Promise<T[]> =>
    salesQuery<T[]>(name, ...args).catch(() => []);
export const searchAddressAutocomplete = suggest<
  [query: string, includeGoogle?: boolean],
  S.AutocompleteSuggestion
>("searchAddressAutocomplete");
export const searchOrderAddress = suggest<
  [query: string],
  S.AutocompleteSuggestion
>("searchOrderAddress");
export const searchLocationSuggestions = suggest<
  [query: string],
  S.LocationSuggestion
>("searchLocationSuggestions");

// ── Products ────────────────────────────────────────────────────────────────
export const createProduct = action<[S.ProductInput]>("createProduct");
export const updateProduct =
  action<[id: string, S.ProductInput]>("updateProduct");
export const setProductAvailable = action<[id: string, isAvailable: boolean]>(
  "setProductAvailable",
);
export const archiveProduct = action<Id>("archiveProduct");
export const restoreProduct = action<Id>("restoreProduct");
export const deleteProduct = action<Id>("deleteProduct");
export const bulkDeleteProducts = action<Ids, Deleted>("bulkDeleteProducts");

// ── Stock ───────────────────────────────────────────────────────────────────
export const changeStock = action<[S.StockInput], { stockQty?: number }>(
  "changeStock",
);
export const setLowStock =
  action<[productId: string, lowStockQty?: number]>("setLowStock");
export const stopCounting = action<[productId: string]>("stopCounting");

// ── Riders ──────────────────────────────────────────────────────────────────
export const saveRider =
  action<[{ id?: string; name: string; phone?: string }]>("saveRider");
export const setRiderActive =
  action<[riderId: string, isActive: boolean]>("setRiderActive");
/** The secret of the rider's link, readable only now. */
export const createRiderLink = action<[riderId: string], { secret?: string }>(
  "createRiderLink",
);
export const receiveRiderCash =
  action<[riderId: string, amountBdt: number]>("receiveRiderCash");
export const assignRider =
  action<[orderId: string, riderId?: string]>("assignRider");
export const updateDelivery =
  action<
    [
      orderId: string,
      input:
        | { step: "start" }
        | { step: "deliver"; cashBdt: number }
        | { step: "fail"; reason?: string },
    ]
  >("updateDelivery");

// ── Orders ──────────────────────────────────────────────────────────────────
export const updateOrder = action<[S.UpdateOrderInput]>("updateOrder");
export const createChatOrder = action<
  [S.ChatOrderInput],
  Partial<S.ChatOrderResult>
>("createChatOrder");
export const rejectOrderDraft =
  action<[id: string, reason?: string]>("rejectOrderDraft");
export const setOrderStage = action<
  [orderId: string, stageId: string],
  { stageName?: string }
>("setOrderStage");
export const saveOrderStages = action<[S.OrderStageInput[]]>("saveOrderStages");
export const saveSalesSettings =
  action<
    [
      Partial<{
        businessType: S.BusinessType;
        useSuggestedSteps: boolean;
        deliveryFees: S.DeliveryFee[];
        aiOrders: boolean;
        aiPictures: boolean;
        invoice: { [K in keyof S.InvoiceDetails]?: string };
      }>,
    ]
  >("saveSalesSettings");
export const recordPayment = action<[S.PaymentInput]>("recordPayment");
/** Pays a customer's orders with something due, the oldest first. */
export const receiveCustomerPayment = action<
  [businessId: string, Omit<S.PaymentInput, "orderId" | "kind">]
>("receiveCustomerPayment");
export const voidPayment = action<Id>("voidPayment");
export const issueInvoice = action<Id, { invoiceNumber?: number }>(
  "issueInvoice",
);
export const cancelOrder = action<Id>("cancelOrder");
export const deleteOrder = action<Id>("deleteOrder");
export const bulkDeleteOrders = action<Ids, Deleted>("bulkDeleteOrders");

// ── Maps ────────────────────────────────────────────────────────────────────
export const fetchLiveRestaurantProspects = action<
  [{ lat: number; lon: number; radiusMeters?: number }],
  { prospects?: S.RestaurantProspect[] }
>("fetchLiveRestaurantProspects");
export const searchLivePlacesAcrossBD = suggest<
  [query: string],
  S.RestaurantProspect
>("searchLivePlacesAcrossBD");
export const calculateGeoapifyRoute = action<
  [
    {
      originLat: number;
      originLon: number;
      destLat: number;
      destLon: number;
      mode?: "drive" | "motorcycle" | "walk" | "bicycle";
    },
  ],
  Omit<S.RouteResult, "success" | "error">
>("calculateGeoapifyRoute");
export const saveMapSettings = action<[S.MapSettingsInput]>("saveMapSettings");
export const testMapProvider = action<
  [S.MapEngine],
  Partial<S.MapProviderTestResult>
>("testMapProvider");
export const syncGoogleMapsPinsChunk = action<
  [batchSize: number, cursor: string | null],
  Partial<S.GooglePinSyncResult>
>("syncGoogleMapsPinsChunk");

// ── Import ──────────────────────────────────────────────────────────────────
type Resolutions = Record<string, S.CachedBusinessResolution>;
export const previewAndGeocodeChunk = action<
  [rows: S.RawImportRow[], cache?: Resolutions, engine?: S.GeocodeEngine],
  { rows?: S.ResolvedImportRow[]; updatedCache?: Resolutions }
>("previewAndGeocodeChunk");
export const commitImportBatch = action<
  [S.ResolvedImportRow[]],
  {
    message?: string;
    importedOrdersCount?: number;
    newBusinessesCount?: number;
    linkedBusinessesCount?: number;
  }
>("commitImportBatch");

// ── Courier ─────────────────────────────────────────────────────────────────
type SteadfastKeys = { apiKey: string; secretKey: string };
export const testSteadfastConnection = action<
  [SteadfastKeys?],
  { balance?: number }
>("testSteadfastConnection");
export const saveSteadfastApiCredentials = action<
  [SteadfastKeys & { password: string }]
>("saveSteadfastApiCredentials");
export const saveWebhookSettings = action<
  [{ webhookSecret: string; password: string }]
>("saveWebhookSettings");
export const rotateWebhookUrl = action<[]>("rotateWebhookUrl");
export const disconnectSteadfastCourier = action<[]>(
  "disconnectSteadfastCourier",
);
export const syncSteadfastOrders = action<[], Partial<S.CourierSyncResult>>(
  "syncSteadfastOrders",
);

/** Sends an order's parcel; the amount is what the courier will collect. */
export const bookCourier = action<
  [orderId: string, input?: S.CourierBookingInput],
  { collectBdt?: number; trackingCode?: string | null }
>("bookCourier");
/** For a parcel that was cancelled at the courier. */
export const releaseCourier = action<Id>("releaseCourier");

// ── Chat ────────────────────────────────────────────────────────────────────
export const linkBusinessToContact = action<
  [businessId: string, contactId: string]
>("linkBusinessToContact");
export const unlinkContact = action<Id>("unlinkContact");
export const createBusinessFromContact = action<
  [contactId: string, name?: string],
  { businessId?: string }
>("createBusinessFromContact");
