/** Request and response shapes of the sales module, shared by API and web. */

export type SalesOrderStatusValue =
  | "PENDING"
  | "COMPLETED"
  | "CANCELLED"
  | "RETURNED"
  | "PARTIAL"
  | "UNKNOWN";

/** Outcome of a sales write. `error` is set exactly when `success` is false. */
export interface SalesActionResult {
  success?: boolean;
  error?: string;
  /** Refused because the count says there is not enough. */
  short?: boolean;
}

// ── Businesses ──────────────────────────────────────────────────────────────

export interface BusinessInput {
  name: string;
  customerType?: CustomerType;
  category?: string;
  area?: string;
  district?: string;
  contactName?: string;
  phoneRaw?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  osmLatitude?: number | null;
  osmLongitude?: number | null;
  osmPlaceId?: string | null;
  osmFormattedAddress?: string | null;
  googleLatitude?: number | null;
  googleLongitude?: number | null;
  googlePlaceId?: string | null;
  googleFormattedAddress?: string | null;
  customLatitude?: number | null;
  customLongitude?: number | null;
  placeProvider?: string | null;
}

export interface BusinessFilters {
  q?: string;
  category?: string;
  area?: string;
  district?: string;
  orderColor?: "ALL" | "GREEN" | "YELLOW" | "RED";
  isActive?: boolean;
}

export interface BusinessListItem {
  id: string;
  name: string;
  category: string | null;
  area: string | null;
  district: string | null;
  contactName: string | null;
  phoneRaw: string | null;
  phoneNormalized: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinateSource: string | null;
  isActive: boolean;
  orderCount: number;
  customerType: CustomerType;
  isGreen: boolean;
  createdAt: string;
  latestOrderTime: number | null;
}

export interface GeocodeAddressActionResult {
  success: boolean;
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
  resolvedDistrict?: string | null;
  osmLatitude?: number;
  osmLongitude?: number;
  osmPlaceId?: string;
  osmFormattedAddress?: string;
  googleLatitude?: number;
  googleLongitude?: number;
  googlePlaceId?: string;
  googleFormattedAddress?: string;
  providerUsed?: GeocodeProviderUsed;
  error?: string;
}

export interface AutocompleteSuggestion {
  formatted: string;
  area: string;
  district: string;
  latitude: number;
  longitude: number;
  placeId?: string;
  provider?: "GOOGLE" | "GEOAPIFY";
}

// ── Products and orders ─────────────────────────────────────────────────────

export interface ProductInput {
  name: string;
  sku?: string;
  unit?: string;
  priceBdt?: number | null;
  category?: string;
  options?: ProductOption[];
  /** Both or neither: the unit price from this quantity up. */
  wholesalePriceBdt?: number | null;
  wholesaleMinQty?: number | null;
  /** A new picture. Null removes the picture, leaving it out keeps it. */
  imageDataUrl?: string | null;
}

/** Something to choose with a product, such as its size or add-ons. */
export interface ProductOption {
  name: string;
  /** Exactly one choice, or any number of them. */
  pick: "one" | "any";
  /** The price is added to the product's own. */
  choices: { name: string; priceBdt: number }[];
}

export interface ItemChoice {
  option: string;
  name: string;
}

export type BusinessType = "restaurant" | "shop" | "distributor" | "general";

export interface DeliveryFee {
  name: string;
  priceBdt: number;
}

export interface SalesSettings {
  /** Null until someone chooses; the workspace then works as "general". */
  businessType: BusinessType | null;
  deliveryFees: DeliveryFee[];
  invoice: InvoiceDetails;
  /** The number customers send bKash to, set with the AI assistant. */
  bkashNumber: string | null;
  /** Whether the AI writes down orders customers place in a chat. */
  aiOrders: boolean;
  /** Whether it may also send product pictures; needs `aiOrders`. */
  aiPictures: boolean;
}

/** An order whose invoice can be sent in a chat. */
export interface InvoiceChoice {
  id: string;
  orderNumber: string;
  orderedAt: string | null;
  totalBdt: number | null;
  /** Null until the invoice is created. */
  invoiceNumber: number | null;
  balance: OrderBalance;
}

/** What an invoice says about the business; the workspace name by default. */
export interface InvoiceDetails {
  name: string | null;
  address: string | null;
  phone: string | null;
  note: string | null;
}

export type PaymentMethod =
  | "cash"
  | "bkash"
  | "nagad"
  | "card"
  | "bank"
  | "courier";

export interface OrderBalance {
  /** "none" when nothing is known or owed; "refund" when the shop owes. */
  state: "none" | "unpaid" | "partial" | "paid" | "refund";
  paidBdt: number;
  dueBdt: number;
  refundBdt: number;
}

export interface PaymentInput {
  /** Chosen by the form, so sending it twice records one payment. */
  id: string;
  orderId: string;
  kind: "payment" | "refund";
  amountBdt: number;
  method: PaymentMethod;
  /** A transaction ID, or any other number that proves the payment. */
  reference?: string;
  note?: string;
}

export interface OrderPayment {
  id: string;
  kind: "payment" | "refund";
  amountBdt: number;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  recordedBy: string | null;
  createdAt: string;
  /** Taken back as a mistake. */
  voided: boolean;
}

export type PaymentPeriod = "today" | "week" | "month";

/** Money in during a period: the sums of all of it, and one page of the list. */
export interface PaymentsReceived {
  methods: {
    method: PaymentMethod;
    receivedBdt: number;
    refundedBdt: number;
  }[];
  payments: (Omit<OrderPayment, "note" | "voided"> & {
    orderId: string;
    orderNumber: string;
    customerName: string;
  })[];
  page: number;
  paymentCount: number;
  /** Cash of any day that riders have not handed over yet. */
  withRidersBdt: number;
}

/** Who owes: the sums of everybody, and one page of the customers searched for. */
export interface CustomerDues {
  totalDueBdt: number;
  totalRefundBdt: number;
  page: number;
  /** Customers that match the search; everybody without one. */
  customerCount: number;
  /** The largest dues first. */
  customers: {
    businessId: string;
    name: string;
    phone: string | null;
    dueBdt: number;
    refundBdt: number;
    /** Orders with something due. */
    orderCount: number;
    oldestDueAt: string | null;
  }[];
}

/** One line of an order, for those who make or deliver it. */
export interface OpenItem {
  id: string;
  name: string;
  quantity: number;
  /** What the customer wants for this item only. */
  note: string | null;
}

/** An order still being worked on. */
export interface BoardOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  /** The chat it was taken in. */
  contactId: string | null;
  status: string;
  stage: OrderStage | null;
  fulfilment: Fulfilment | null;
  tableName: string | null;
  note: string | null;
  createdAt: string;
  /** See `needed-at`. Null means as soon as possible. */
  neededAt: string | null;
  items: OpenItem[];
  balance: OrderBalance;
  rider: OrderRider | null;
}

// ── Stock ───────────────────────────────────────────────────────────────────

export interface StockProduct {
  id: string;
  name: string;
  unit: string | null;
  /** Below zero when more was ordered than there was. */
  stockQty: number;
  /** Warn from this quantity down. */
  lowStockQty: number | null;
  isLow: boolean;
}

export interface StockOverview {
  /** The ones running out first. */
  counted: StockProduct[];
  uncounted: { id: string; name: string; unit: string | null }[];
}

export interface StockInput {
  /** Chosen by the form, so sending it twice changes the stock once. */
  id: string;
  productId: string;
  /** "count" sets the stock; the first one starts counting the product. */
  kind: "received" | "lost" | "count";
  quantity: number;
  note?: string;
}

export interface StockMovement {
  id: string;
  kind: "order" | "received" | "lost" | "count";
  /** What it added; negative when it took away. */
  quantity: number;
  stockAfter: number;
  orderId: string | null;
  orderNumber: string | null;
  note: string | null;
  by: string | null;
  createdAt: string;
}

// ── Riders ──────────────────────────────────────────────────────────────────

export type RiderStatus = "assigned" | "on_way" | "delivered" | "failed";

/** Who takes an order to the customer, and how far it is. */
export interface OrderRider {
  id: string;
  name: string;
  status: RiderStatus;
  /** Why it could not be delivered. */
  note: string | null;
  at: string | null;
}

export interface DeliveryStop {
  id: string;
  orderNumber: string;
  customerName: string;
  phone: string | null;
  address: string | null;
  pin: { latitude: number; longitude: number } | null;
  items: OpenItem[];
  note: string | null;
  neededAt: string | null;
  /** Null when nobody recorded whether the order was paid. */
  collectBdt: number | null;
  createdAt: string;
  rider: OrderRider | null;
  /** The courier was asked to take it, but its answer never came. */
  courierUnsure: boolean;
}

/** The parcel a courier has for an order. */
export interface OrderCourier {
  /** "unsure": the courier was asked, but its answer never came. */
  state: "sending" | "unsure" | "booked";
  consignmentId: string | null;
  trackingCode: string | null;
  /** In the courier's own words, such as "in_review". */
  status: string | null;
  collectBdt: number | null;
}

/** What differs from the order itself; anything left out is taken from it. */
export interface CourierBookingInput {
  name?: string;
  phone?: string;
  address?: string;
  collectBdt?: number;
  note?: string;
}

export interface Rider {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  hasLink: boolean;
  openCount: number;
  deliveredToday: number;
  /** Collected from customers and not handed over yet. */
  cashBdt: number;
}

export interface Deliveries {
  riders: Rider[];
  /** Open deliveries, the longest waiting first. */
  orders: DeliveryStop[];
}

/** What a rider sees on their own page. */
export interface RiderDay {
  shopName: string;
  riderName: string;
  deliveredToday: number;
  cashBdt: number;
  stops: DeliveryStop[];
}

export interface OrderBoard {
  orders: BoardOrder[];
  /** Open orders in all; the oldest beyond the limit are left out. */
  total: number;
}

export interface OrderItemInput {
  productId?: string | null;
  sourceProductName?: string | null;
  quantity: number;
  unitPriceBdt: number;
  choices?: ItemChoice[];
  note?: string | null;
}

/** A step of this workspace's own order flow, and the status it stands for. */
export interface OrderStage {
  id: string;
  name: string;
  status: OrderStageStatus;
  /** Skipped by orders the customer collects or eats here. */
  deliveryOnly: boolean;
}

export type OrderStageStatus = "PENDING" | "COMPLETED" | "CANCELLED";

export interface OrderStageInput {
  /** Absent for a step being added. */
  id?: string;
  name: string;
  status: OrderStageStatus;
  deliveryOnly?: boolean;
}

export type CustomerType = "business" | "person";
export type Fulfilment = "delivery" | "pickup" | "dine_in";

/** What the order form of a chat starts from. */
export interface ChatOrderStart {
  customer: {
    /** Null until the first order saves this customer. */
    businessId: string | null;
    name: string;
    phone: string | null;
    address: string | null;
    type: CustomerType;
    hasPin: boolean;
  };
  products: {
    id: string;
    name: string;
    unit: string | null;
    priceBdt: number | null;
    category: string | null;
    options: ProductOption[];
    wholesalePriceBdt: number | null;
    wholesaleMinQty: number | null;
    isAvailable: boolean;
    /** Null while nobody counts it. */
    stockQty: number | null;
    imageUrl: string | null;
  }[];
  settings: SalesSettings;
  lastOrder: {
    items: OrderItemInput[];
    deliveryFeeBdt: number;
    fulfilment: Fulfilment | null;
  } | null;
  /** The order the AI took down, still to be decided on. */
  draft: OrderDraft | null;
}

/** Something the customer has not said yet about an order the AI took. */
export interface DraftGap {
  need: "fulfilment" | "address" | "phone" | "table" | "choice" | "price";
  item?: string;
  option?: string;
}

export interface DraftItem {
  productId: string;
  sourceProductName: string;
  quantity: number;
  /** Null when the product has no price. */
  unitPriceBdt: number | null;
  choices: ItemChoice[];
  note?: string;
}

/** An order the AI took down in a chat. A member approves or rejects it. */
export interface OrderDraft {
  id: string;
  contactId: string;
  /** Goes up with every change the customer makes. */
  revision: number;
  /** Null when the customer gave no other name than the chat shows. */
  customerName: string | null;
  phone: string | null;
  fulfilment: Fulfilment | null;
  tableName: string | null;
  address: string | null;
  /** Null when the charge for the place is not known. */
  deliveryFeeBdt: number | null;
  items: DraftItem[];
  gaps: DraftGap[];
  note: string | null;
  /** See `needed-at`. Null means as soon as possible. */
  neededAt: string | null;
  /** What the customer says they paid. Nobody has checked it. */
  paymentClaim: string | null;
  totalBdt: number;
  updatedAt: string;
}

export interface OrderDraftList {
  open: (OrderDraft & { contactName: string })[];
  /** The latest ones that need nothing more. */
  decided: {
    id: string;
    contactId: string;
    contactName: string;
    status: "approved" | "rejected" | "cancelled";
    reason: string | null;
    orderId: string | null;
    orderNumber: string | null;
    decidedAt: string;
  }[];
}

export interface ChatOrderInput {
  /** Chosen by the form, so sending it twice records one order. */
  id: string;
  /** The chat it was taken in; null for an order taken elsewhere. */
  contactId: string | null;
  /** The saved customer of an order taken elsewhere. */
  businessId?: string;
  /** When it was ordered, if not now. */
  orderedAt?: string;
  customer: { name: string; phone?: string; type: CustomerType };
  fulfilment: Fulfilment;
  /** Where a dine-in customer sits. */
  tableName?: string;
  address?: string;
  /** The place picked on the map or from the suggestions. */
  pin?: { latitude: number; longitude: number; area?: string };
  /** Also keep the address and pin as this customer's own. */
  saveAddress?: boolean;
  items: OrderItemInput[];
  deliveryFeeBdt?: number;
  note?: string;
  /** Left out for an order wanted as soon as possible. */
  neededAt?: string;
  /** The AI's draft this approves, as the member read it. */
  draft?: Pick<OrderDraft, "id" | "revision">;
  /** Money already received for it. */
  payment?: Pick<PaymentInput, "amountBdt" | "method" | "reference">;
  /** Take the order although the count says there is not enough. */
  allowShort?: boolean;
}

export interface ChatOrderResult {
  orderId: string;
  orderNumber: string;
  businessId: string;
  customerName: string;
  customerCreated: boolean;
  /** Whether the customer now shows on the map. */
  onMap: boolean;
  totalBdt: number;
}

export interface OrderInput {
  businessId: string;
  orderedAt?: string | null;
  status?: SalesOrderStatusValue;
  source?: string;
  externalOrderId?: string;
  items: OrderItemInput[];
  allowShort?: boolean;
}

export interface UpdateOrderInput {
  id: string;
  orderedAt?: string | null;
  status?: SalesOrderStatusValue;
  externalOrderId?: string | null;
  totalAmountBdt?: number | null;
  isDirectTotal?: boolean;
  items?: OrderItemInput[];
  /** Null for as soon as possible; left out to keep it. */
  neededAt?: string | null;
  allowShort?: boolean;
}

export interface OrderFilters {
  q?: string;
  businessId?: string;
  status?: SalesOrderStatusValue | "ALL";
}

// ── Dashboard ───────────────────────────────────────────────────────────────

export interface MonthlyTrendItem {
  key: string;
  label: string;
  revenue: number;
  orders: number;
}

export interface DistrictSalesItem {
  district: string;
  revenue: number;
  orders: number;
  percentage: number;
}

export interface OrderStatusBreakdown {
  status: string;
  count: number;
  revenue: number;
  percentage: number;
}

export interface DashboardKPIData {
  /** Whether this member may see money. Amounts are zero when false. */
  isAdmin: boolean;
  userRole: string;
  totalBusinesses: number;
  totalProducts: number;
  totalOrders: number;
  completedOrdersCount: number;
  pendingRevenue: number;
  totalRevenue: number;
  avgOrderValue: number;
  greenBusinesses: number;
  redBusinesses: number;
  unlocatedBusinesses: number;
  monthlyTrend: MonthlyTrendItem[];
  districtSales: DistrictSalesItem[];
  statusBreakdown: OrderStatusBreakdown[];
  recentOrders: {
    id: string;
    externalOrderId: string | null;
    businessName: string;
    businessArea: string;
    orderedAt: string | null;
    status: string;
    itemCount: number;
    totalBdt: number;
  }[];
}

/** The few sales numbers on the main dashboard; null where not allowed. */
export interface SalesToday {
  /** Today's orders in Dhaka, without the cancelled and returned ones. */
  soldTodayBdt: number | null;
  openOrders: number;
  dueBdt: number | null;
  aiOrders: number | null;
}

// ── Maps ────────────────────────────────────────────────────────────────────

export type MapEngine = "google" | "geoapify";
export type GeocodeEngine = "BOTH" | "GOOGLE" | "GEOAPIFY";
export type GeocodeProviderUsed = GeocodeEngine | "NONE";

export interface MapBusiness {
  id: string;
  name: string;
  category: string | null;
  area: string | null;
  district: string | null;
  address: string | null;
  phoneRaw: string | null;
  latitude: number | null;
  longitude: number | null;
  osmLatitude?: number | null;
  osmLongitude?: number | null;
  googleLatitude?: number | null;
  googleLongitude?: number | null;
  customLatitude?: number | null;
  customLongitude?: number | null;
  coordinateSource?: string | null;
  isLocated: boolean;
  orderCount: number;
  /** Orders still to be delivered, and the step of the newest one. */
  openOrderCount: number;
  openOrderStage: string | null;
  /** Yellow while an order is open. */
  markerColor: "green" | "yellow";
}

export interface MapFilterParams {
  q?: string;
  category?: string;
  district?: string;
  area?: string;
  orderColor?: "ALL" | "GREEN" | "YELLOW" | "RED";
  engine?: "GOOGLE" | "GEOAPIFY" | "AUTO";
}

export interface RestaurantProspect {
  id: string;
  name: string;
  category: string;
  address: string;
  latitude: number;
  longitude: number;
  phoneRaw?: string;
  isClient: boolean;
  isArchived?: boolean;
  clientBusinessId?: string;
  orderCount?: number;
  openOrderCount?: number;
  markerColor: "green" | "yellow" | "red" | "gray";
}

export interface ProspectInput {
  name: string;
  address?: string;
  category?: string;
  area?: string;
  district?: string;
  latitude: number;
  longitude: number;
  externalPlaceId?: string;
}

export interface RouteResult {
  success: boolean;
  distanceKm?: number;
  durationMin?: number;
  // biome-ignore lint/suspicious/noExplicitAny: GeoJSON passed straight to the map
  geojson?: any;
  error?: string;
}

/** Keys the browser needs to draw a map. These are public by nature. */
export interface MapClientConfig {
  defaultEngine: MapEngine;
  googleBrowserKey: string | null;
  googleMapId: string | null;
  geoapifyKey: string | null;
}

export interface MapSettingsDTO {
  defaultEngine: MapEngine;
  googleBrowserKey: string;
  googleMapId: string;
  geoapifyKey: string;
  hasGoogleServerKey: boolean;
  usesPlatformGoogleKey: boolean;
  usesPlatformGeoapifyKey: boolean;
}

export interface MapSettingsInput {
  defaultEngine: MapEngine;
  googleBrowserKey: string;
  googleMapId: string;
  geoapifyKey: string;
  /** Omitted keeps the stored key; an empty string removes it. */
  googleServerKey?: string;
  password: string;
}

export interface GeospatialSyncStats {
  totalBusinesses: number;
  osmLocatedCount: number;
  googleLocatedCount: number;
  missingGoogleCount: number;
  googleKeyConfigured: boolean;
  geoapifyKeyConfigured: boolean;
}

export interface MapProviderTestResult {
  success: boolean;
  latencyMs: number;
  message: string;
  details?: string;
}

export interface GooglePinSyncResult {
  success: boolean;
  processedCount: number;
  successCount: number;
  remainingCount: number;
  completed: boolean;
  /** Pass back to continue after the rows this call tried. */
  cursor: string | null;
  error?: string;
}

// ── Import ──────────────────────────────────────────────────────────────────

export interface RawImportRow {
  rowId: string;
  businessName: string;
  category?: string;
  location: string;
  totalPrice?: number | null;
  phoneRaw: string;
  date: string;
  statusRaw: string;
  consignmentId?: string;
  trackingCode?: string;
  orderId?: string;
  invoice?: string;
}

interface DualCoordinates {
  osmLatitude?: number;
  osmLongitude?: number;
  osmPlaceId?: string;
  osmFormattedAddress?: string;
  googleLatitude?: number;
  googleLongitude?: number;
  googlePlaceId?: string;
  googleFormattedAddress?: string;
  providerUsed?: GeocodeProviderUsed;
}

export interface ResolvedImportRow extends DualCoordinates {
  rowId: string;
  businessName: string;
  category?: string;
  location: string;
  totalPrice?: number | null;
  phoneRaw: string;
  phoneNormalized: string;
  date: string;
  status: SalesOrderStatusValue;
  statusRaw: string;
  isExistingBusiness: boolean;
  existingBusinessId?: string;
  geocodeStatus: "resolved" | "needs_location";
  placeId?: string;
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
  confidence?: number;
  businessDedupeKey: string;
  /** Set when a person picked the location in the review table. */
  manualLocation?: boolean;
  consignmentId?: string;
  trackingCode?: string;
  orderId?: string;
  invoice?: string;
}

export interface CachedBusinessResolution extends DualCoordinates {
  isExisting: boolean;
  existingId?: string;
  placeId?: string;
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
  geocodeStatus: "resolved" | "needs_location";
  confidence?: number;
}

export interface LocationSuggestion {
  placeId: string;
  latitude: number;
  longitude: number;
  formattedAddress: string;
}

// ── Courier ─────────────────────────────────────────────────────────────────

export interface CourierConfigDTO {
  provider: string;
  hasCredentials: boolean;
  apiKeyHint: string | null;
  webhookUrl: string | null;
  hasWebhookSecret: boolean;
  isActive: boolean;
  balance: number | null;
  lastSyncedAt: string | null;
  lastTestedAt: string | null;
}

export interface CourierSyncResult {
  success: boolean;
  checkedCount: number;
  updatedCount: number;
  /** Orders Steadfast answered for without a usable status. */
  unknownCount?: number;
  /** Orders it did not answer for; they are asked about again next time. */
  failedCount?: number;
  lastSyncedAt?: string;
  error?: string;
}

export interface WebhookEventDTO {
  id: string;
  provider: string;
  eventType: string | null;
  invoice: string | null;
  status: string | null;
  resultStatus: string;
  error: string | null;
  createdAt: string;
  payloadSnippet: string;
}

export interface WebhookEventsResponseDTO {
  events: WebhookEventDTO[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

// ── Chat link ───────────────────────────────────────────────────────────────

export interface ContactSalesSummary {
  /** The business linked to this contact, or the one sharing its phone. */
  business: {
    id: string;
    name: string;
    area: string | null;
    district: string | null;
    isActive: boolean;
    linked: boolean;
  } | null;
  /** Null for a member who may not see orders. */
  orderCount: number | null;
  completedRevenueBdt: number | null;
  dueBdt: number;
  recentOrders: {
    id: string;
    externalOrderId: string | null;
    orderedAt: string | null;
    status: SalesOrderStatusValue;
    stage: OrderStage | null;
    totalBdt: number | null;
    balance: OrderBalance;
  }[];
}
