import { isNeededAt } from "@converra/shared";
import { z } from "zod";
import { imageDataUrl } from "../../lib/image-data-url.js";
import type { PlanFeature } from "../billing/entitlements.service.js";
import type { MemberPermissions } from "../permission.service.js";
import * as businesses from "./businesses.service.js";
import * as chat from "./chat-link.service.js";
import * as chatOrders from "./chat-order.service.js";
import type { SalesContext } from "./context.js";
import * as courier from "./courier.service.js";
import * as booking from "./courier-booking.service.js";
import { getDashboardKPIs, getSalesToday } from "./dashboard.service.js";
import * as importer from "./import.service.js";
import * as map from "./map.service.js";
import * as mapSettings from "./map-settings.service.js";
import * as drafts from "./order-drafts.service.js";
import * as orders from "./orders.service.js";
import * as invoiceChat from "./invoice-chat.service.js";
import * as payments from "./payments.service.js";
import * as products from "./products.service.js";
import * as riders from "./riders.service.js";
import * as settings from "./settings.service.js";
import * as stages from "./stages.service.js";
import * as stock from "./stock.service.js";

// ── Argument shapes ─────────────────────────────────────────────────────────

const id = z.string().uuid();
const ids = z.array(id).min(1).max(5000);
const short = z.string().max(500);
const long = z.string().max(2000);
const page = z.number().int().min(1).max(100_000);
const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
/** Forms send null, undefined or a value for the same empty field. */
const maybe = <T extends z.ZodTypeAny>(schema: T) =>
  schema.nullish().transform((value) => value ?? undefined) as z.ZodType<
    z.output<T> | undefined,
    z.ZodTypeDef,
    z.input<T> | null | undefined
  >;
const money = z.number().min(0).max(999_999_999_999);
const status = z.enum([
  "PENDING",
  "COMPLETED",
  "CANCELLED",
  "RETURNED",
  "PARTIAL",
  "UNKNOWN",
]);
const date = z
  .string()
  .max(40)
  .refine((value) => !Number.isNaN(Date.parse(value)), "Enter a valid date.");
const emptyAsNull = z.literal("").transform(() => null);
const orderDate = z.union([emptyAsNull, date]).nullish();

const pins = {
  osmLatitude: maybe(latitude),
  osmLongitude: maybe(longitude),
  osmPlaceId: maybe(short),
  osmFormattedAddress: maybe(long),
  googleLatitude: maybe(latitude),
  googleLongitude: maybe(longitude),
  googlePlaceId: maybe(short),
  googleFormattedAddress: maybe(long),
};
const business = z.object({
  name: short.trim().min(1, "Business name is required."),
  customerType: maybe(z.enum(["business", "person"])),
  category: maybe(short),
  area: maybe(short),
  district: maybe(short),
  contactName: maybe(short),
  phoneRaw: maybe(z.string().max(60)),
  address: maybe(long),
  latitude: maybe(latitude),
  longitude: maybe(longitude),
  ...pins,
  customLatitude: maybe(latitude),
  customLongitude: maybe(longitude),
  placeProvider: maybe(short),
});
const orderColor = z.enum(["ALL", "GREEN", "YELLOW", "RED"]);
const filters = {
  q: maybe(short),
  category: maybe(short),
  area: maybe(short),
  district: maybe(short),
  orderColor: maybe(orderColor),
};
const label = (what: string) =>
  z.string().trim().min(1, `Every ${what} needs a name.`).max(60);
const distinct = (names: { name: string }[]) =>
  new Set(names.map(({ name }) => name.toLowerCase())).size === names.length;
const priced = (what: string) =>
  z.object({ name: label(what), priceBdt: money });
const product = z
  .object({
    name: short.trim().min(1, "Product name is required."),
    sku: maybe(short),
    unit: maybe(short),
    priceBdt: money.nullish(),
    category: maybe(z.string().max(60)),
    options: maybe(
      z
        .array(
          z.object({
            name: label("option"),
            pick: z.enum(["one", "any"]),
            choices: z
              .array(priced("choice"))
              .min(1, "Every option needs a choice.")
              .max(30)
              .refine(distinct, "An option lists the same choice twice."),
          }),
        )
        .max(10)
        .refine(distinct, "Two options have the same name."),
    ),
    wholesalePriceBdt: money.nullish(),
    wholesaleMinQty: z.number().positive().max(999_999_999).nullish(),
    // Null removes the picture, so it must not be read as left out.
    imageDataUrl: imageDataUrl("picture").nullable().optional(),
  })
  .refine(
    (p) => (p.wholesalePriceBdt == null) === (p.wholesaleMinQty == null),
    "Enter both the wholesale price and the quantity it starts from.",
  );
const orderItem = z.object({
  productId: z.union([emptyAsNull, id]).nullish(),
  sourceProductName: short.nullish(),
  quantity: z.number().min(0).max(999_999_999),
  unitPriceBdt: money,
  choices: maybe(z.array(z.object({ option: short, name: short })).max(100)),
  note: short.nullish(),
});
const neededAt = z
  .string()
  .refine(isNeededAt, "Enter a day that exists, and a time.");
const items = z.array(orderItem).max(500);
const payment = {
  amountBdt: z
    .number()
    .positive("Enter an amount.")
    .max(999_999_999_999)
    .transform((value) => Math.round(value * 100) / 100)
    .refine((value) => value > 0, "Enter an amount."),
  method: z.enum(["cash", "bkash", "nagad", "card", "bank", "courier"]),
  reference: maybe(z.string().max(100)),
};
const stageStatus = z.enum(["PENDING", "COMPLETED", "CANCELLED"]);
const rawRow = z.object({
  rowId: short,
  businessName: short,
  category: maybe(short),
  location: long,
  totalPrice: z.number().nullish(),
  phoneRaw: z.string().max(100),
  date: z.string().max(100),
  statusRaw: short,
  consignmentId: maybe(short),
  trackingCode: maybe(short),
  orderId: maybe(short),
  invoice: maybe(short),
});
const location = {
  ...pins,
  placeId: maybe(short),
  latitude: maybe(latitude),
  longitude: maybe(longitude),
  formattedAddress: maybe(long),
  confidence: maybe(z.number()),
  geocodeStatus: z.enum(["resolved", "needs_location"]),
  providerUsed: maybe(z.enum(["BOTH", "GOOGLE", "GEOAPIFY", "NONE"])),
};
const resolvedRow = rawRow.extend({
  ...location,
  businessName: short.trim().min(1),
  totalPrice: money.nullish(),
  phoneNormalized: z.string().max(100),
  status,
  isExistingBusiness: z.boolean(),
  existingBusinessId: maybe(id),
  businessDedupeKey: z.string().max(600),
  manualLocation: maybe(z.boolean()),
});
const cached = z.object({
  ...location,
  isExisting: z.boolean(),
  existingId: maybe(id),
});
const engine = z.enum(["google", "geoapify"]);
const secret = z.string().trim().max(500);
const password = z.string().min(1, "Enter your account password.").max(200);

// ── Registry ────────────────────────────────────────────────────────────────

type Needed = keyof MemberPermissions | (keyof MemberPermissions)[];

export interface SalesAction {
  /** A write also needs a live subscription. */
  write: boolean;
  /** Any one of a list is enough. */
  permission: Needed;
  feature: PlanFeature;
  args: z.ZodTuple;
  /** The last argument carries the member's password, checked before running. */
  confirmsPassword: boolean;
  run: (ctx: SalesContext, ...args: never[]) => Promise<unknown>;
}

type Options = Partial<Pick<SalesAction, "feature" | "confirmsPassword">>;

function define(write: boolean) {
  return <T extends [] | [z.ZodTypeAny, ...z.ZodTypeAny[]]>(
    permission: Needed,
    args: T,
    run: (
      ctx: SalesContext,
      ...args: z.output<z.ZodTuple<T>>
    ) => Promise<unknown>,
    options: Options = {},
  ): SalesAction => ({
    write,
    permission,
    feature: options.feature ?? "sales",
    confirmsPassword: options.confirmsPassword ?? false,
    args: z.tuple(args as [z.ZodTypeAny, ...z.ZodTypeAny[]]) as z.ZodTuple,
    run: run as unknown as SalesAction["run"],
  });
}
const read = define(false);
const write = define(true);

const maps = { feature: "maps" } as const;
const imports = { feature: "import" } as const;
const couriers = { feature: "courier" } as const;

/** Everything the sales screens can ask for, by name. */
export const salesActions: Record<string, SalesAction> = {
  // Businesses
  getBusinesses: read(
    "can_view_customers",
    [maybe(z.object({ ...filters, isActive: maybe(z.boolean()) }))],
    businesses.getBusinesses,
  ),
  getBusiness: read("can_view_customers", [id], businesses.getBusiness),
  getBusinessFilterOptions: read(
    "can_view_customers",
    [],
    businesses.getBusinessFilterOptions,
  ),
  geocodeAddressAction: read(
    ["can_add_customers", "can_edit_customers"],
    [short, long],
    businesses.geocodeAddressAction,
  ),
  searchAddressAutocomplete: read(
    ["can_add_customers", "can_edit_customers"],
    [long, maybe(z.boolean())],
    businesses.searchAddressAutocomplete,
  ),
  createBusiness: write(
    "can_add_customers",
    [business],
    businesses.createBusiness,
  ),
  updateBusiness: write(
    "can_edit_customers",
    [id, business],
    businesses.updateBusiness,
  ),
  archiveBusiness: write(
    "can_edit_customers",
    [id],
    businesses.archiveBusiness,
  ),
  restoreBusiness: write(
    "can_edit_customers",
    [id],
    businesses.restoreBusiness,
  ),
  deleteBusiness: write("can_delete_customers", [id], (ctx, businessId) =>
    businesses.bulkDeleteBusinesses(ctx, [businessId]),
  ),
  bulkDeleteBusinesses: write(
    "can_delete_customers",
    [ids],
    businesses.bulkDeleteBusinesses,
  ),

  // Products
  getProducts: read(
    "can_view_products",
    [maybe(z.object({ q: maybe(short), isActive: maybe(z.boolean()) }))],
    products.getProducts,
  ),
  getProductPicture: read(
    "can_view_products",
    [id],
    products.getProductPicture,
  ),
  createProduct: write("can_add_products", [product], products.createProduct),
  updateProduct: write(
    "can_edit_products",
    [id, product],
    products.updateProduct,
  ),
  setProductAvailable: write(
    ["can_edit_products", "can_change_stock"],
    [id, z.boolean()],
    products.setProductAvailable,
  ),
  archiveProduct: write("can_edit_products", [id], products.archiveProduct),
  restoreProduct: write("can_edit_products", [id], products.restoreProduct),
  deleteProduct: write("can_delete_products", [id], (ctx, productId) =>
    products.bulkDeleteProducts(ctx, [productId]),
  ),
  bulkDeleteProducts: write(
    "can_delete_products",
    [ids],
    products.bulkDeleteProducts,
  ),

  // Stock
  getStock: read("can_view_products", [], stock.getStock),
  getStockHistory: read("can_view_products", [id], stock.getStockHistory),
  changeStock: write(
    "can_change_stock",
    [
      z.object({
        id,
        productId: id,
        kind: z.enum(["received", "lost", "count"]),
        quantity: z.number().min(0).max(999_999_999),
        note: maybe(short),
      }),
    ],
    stock.changeStock,
  ),
  setLowStock: write(
    "can_change_stock",
    [id, maybe(z.number().min(0).max(999_999_999))],
    stock.setLowStock,
  ),
  stopCounting: write("can_change_stock", [id], stock.stopCounting),

  // Riders
  getDeliveries: read("can_deliver_orders", [], riders.getDeliveries),
  saveRider: write(
    "can_manage_connections",
    [
      z.object({
        id: maybe(id),
        name: z.string().trim().min(1, "Enter the rider's name.").max(100),
        phone: maybe(z.string().max(60)),
      }),
    ],
    riders.saveRider,
  ),
  setRiderActive: write(
    "can_manage_connections",
    [id, z.boolean()],
    riders.setRiderActive,
  ),
  createRiderLink: write(
    "can_manage_connections",
    [id],
    riders.createRiderLink,
  ),
  receiveRiderCash: write(
    "can_take_payments",
    [id, money],
    riders.receiveRiderCash,
  ),
  assignRider: write("can_deliver_orders", [id, maybe(id)], riders.assignRider),
  updateDelivery: write(
    "can_deliver_orders",
    [
      id,
      z.discriminatedUnion("step", [
        z.object({ step: z.literal("start") }),
        z.object({ step: z.literal("deliver"), cashBdt: money }),
        z.object({ step: z.literal("fail"), reason: maybe(short) }),
      ]),
    ],
    (ctx, orderId, input) => riders.updateDelivery(ctx, orderId, input),
  ),

  // Orders
  getOrders: read(
    "can_view_orders",
    [
      maybe(
        z.object({
          q: maybe(short),
          businessId: maybe(id),
          status: maybe(z.union([status, z.literal("ALL")])),
        }),
      ),
    ],
    orders.getOrders,
  ),
  getOrder: read("can_view_orders", [id], orders.getOrder),
  createOrder: write(
    "can_add_orders",
    [
      z.object({
        businessId: id,
        orderedAt: orderDate,
        status: maybe(status),
        source: maybe(short),
        externalOrderId: maybe(short),
        items,
        allowShort: maybe(z.boolean()),
      }),
    ],
    orders.createOrder,
  ),
  updateOrder: write(
    "can_edit_orders",
    [
      z.object({
        id,
        orderedAt: orderDate,
        status: maybe(status),
        externalOrderId: short.nullish(),
        totalAmountBdt: money.nullish(),
        isDirectTotal: maybe(z.boolean()),
        items: maybe(items),
        // Null means as soon as possible, so it is not read as left out.
        neededAt: neededAt.nullable().optional(),
        allowShort: maybe(z.boolean()),
      }),
    ],
    orders.updateOrder,
  ),
  cancelOrder: write("can_cancel_orders", [id], orders.cancelOrder),
  deleteOrder: write("can_delete_orders", [id], (ctx, orderId) =>
    orders.bulkDeleteOrders(ctx, [orderId]),
  ),
  bulkDeleteOrders: write("can_delete_orders", [ids], orders.bulkDeleteOrders),

  // Order steps
  recordPayment: write(
    "can_take_payments",
    [
      z.object({
        ...payment,
        id,
        orderId: id,
        kind: z.enum(["payment", "refund"]),
        note: maybe(short),
      }),
    ],
    payments.recordPayment,
  ),
  receiveCustomerPayment: write(
    "can_take_payments",
    [id, z.object({ ...payment, id, note: maybe(short) })],
    payments.receiveCustomerPayment,
  ),
  voidPayment: write("can_void_payments", [id], payments.voidPayment),
  issueInvoice: write(
    ["can_add_orders", "can_edit_orders", "can_take_payments"],
    [id],
    payments.issueInvoice,
  ),
  getInvoiceLogo: read("can_view_orders", [], invoiceChat.getInvoiceLogo),
  getContactInvoices: read(
    "can_view_orders",
    [id, maybe(id)],
    invoiceChat.getContactInvoices,
  ),
  getOrderChat: read("can_view_orders", [id], invoiceChat.getOrderChat),
  getPaymentsReceived: read(
    "can_view_revenue",
    [z.enum(["today", "week", "month"]), page],
    payments.getPaymentsReceived,
  ),
  getCustomerDues: read(
    "can_view_revenue",
    [short, page],
    payments.getCustomerDues,
  ),
  getOrderBoard: read("can_view_orders", [], orders.getOrderBoard),
  getSalesSettings: read("can_view_sales", [], settings.getSalesSettings),
  saveSalesSettings: write(
    "can_manage_connections",
    [
      z.object({
        businessType: maybe(
          z.enum(["restaurant", "shop", "distributor", "general"]),
        ),
        useSuggestedSteps: maybe(z.boolean()),
        deliveryFees: maybe(
          z
            .array(priced("delivery area"))
            .max(12)
            .refine(distinct, "Two delivery areas have the same name."),
        ),
        aiOrders: maybe(z.boolean()),
        aiPictures: maybe(z.boolean()),
        invoice: maybe(
          z.object({
            name: maybe(short),
            address: maybe(short),
            phone: maybe(z.string().max(100)),
            note: maybe(short),
          }),
        ),
      }),
    ],
    settings.saveSalesSettings,
  ),
  getOrderStages: read("can_view_sales", [], stages.getOrderStages),
  setOrderStage: write("can_edit_orders", [id, id], stages.setOrderStage),
  saveOrderStages: write(
    "can_manage_connections",
    [
      z
        .array(
          z.object({
            id: maybe(id),
            name: z.string().trim().min(1, "Every step needs a name.").max(40),
            status: stageStatus,
            deliveryOnly: maybe(z.boolean()),
          }),
        )
        .max(
          stages.MAX_STAGES,
          `Use at most ${stages.MAX_STAGES} order steps.`,
        ),
    ],
    stages.saveOrderStages,
  ),

  getDashboardKPIs: read("can_view_sales_overview", [], getDashboardKPIs),
  getSalesToday: read("can_view_sales_overview", [], getSalesToday),

  // Maps
  getMapClientConfig: read(
    "can_view_customers",
    [],
    mapSettings.getMapClientConfig,
    maps,
  ),
  getMapBusinesses: read(
    "can_view_customers",
    [
      maybe(
        z.object({
          ...filters,
          engine: maybe(z.enum(["GOOGLE", "GEOAPIFY", "AUTO"])),
        }),
      ),
    ],
    map.getMapBusinesses,
    maps,
  ),
  fetchLiveRestaurantProspects: read(
    "can_view_customers",
    [
      z.object({
        lat: latitude,
        lon: longitude,
        radiusMeters: maybe(z.number().min(100).max(50_000)),
      }),
    ],
    map.fetchLiveRestaurantProspects,
    maps,
  ),
  searchLivePlacesAcrossBD: read(
    "can_view_customers",
    [short],
    map.searchLivePlacesAcrossBD,
    maps,
  ),
  calculateGeoapifyRoute: read(
    "can_view_customers",
    [
      z.object({
        originLat: latitude,
        originLon: longitude,
        destLat: latitude,
        destLon: longitude,
        mode: maybe(z.enum(["drive", "motorcycle", "walk", "bicycle"])),
      }),
    ],
    map.calculateGeoapifyRoute,
    maps,
  ),
  convertProspectToClient: write(
    "can_add_customers",
    [
      z.object({
        name: short.trim().min(1),
        address: maybe(long),
        category: maybe(short),
        area: maybe(short),
        district: maybe(short),
        latitude,
        longitude,
        externalPlaceId: maybe(short),
      }),
    ],
    map.convertProspectToClient,
    maps,
  ),
  getMapSettings: read(
    "can_manage_connections",
    [],
    mapSettings.getMapSettings,
    maps,
  ),
  saveMapSettings: write(
    "can_manage_connections",
    [
      z.object({
        defaultEngine: engine,
        googleBrowserKey: secret,
        googleMapId: secret,
        geoapifyKey: secret,
        googleServerKey: secret.optional(),
        password,
      }),
    ],
    mapSettings.saveMapSettings,
    { ...maps, confirmsPassword: true },
  ),
  getGeospatialSyncStats: read(
    "can_manage_connections",
    [],
    mapSettings.getGeospatialSyncStats,
    maps,
  ),
  testMapProvider: read(
    "can_manage_connections",
    [engine],
    mapSettings.testMapProvider,
    maps,
  ),
  syncGoogleMapsPinsChunk: write(
    "can_manage_connections",
    [maybe(z.number().int().min(1).max(20)), maybe(id)],
    mapSettings.syncGoogleMapsPinsChunk,
    maps,
  ),

  // Import
  previewAndGeocodeChunk: read(
    "can_import_sales",
    [
      z.array(rawRow).min(1).max(100),
      maybe(z.record(cached)),
      maybe(z.enum(["BOTH", "GOOGLE", "GEOAPIFY"])),
    ],
    importer.previewAndGeocodeChunk,
    imports,
  ),
  searchLocationSuggestions: read(
    "can_import_sales",
    [long],
    businesses.searchLocationSuggestions,
    imports,
  ),
  commitImportBatch: write(
    "can_import_sales",
    [z.array(resolvedRow).min(1).max(20_000)],
    importer.commitImportBatch,
    imports,
  ),

  // Courier
  getCourierReady: read(
    "can_deliver_orders",
    [],
    booking.getCourierReady,
    couriers,
  ),
  bookCourier: write(
    "can_deliver_orders",
    [
      id,
      maybe(
        z.object({
          name: maybe(short),
          phone: maybe(z.string().max(60)),
          address: maybe(long),
          collectBdt: maybe(money),
          // Empty sends none, although the order has one.
          note: maybe(long),
        }),
      ),
    ],
    booking.bookCourier,
    couriers,
  ),
  // Also for a workspace whose plan no longer has couriers.
  releaseCourier: write("can_deliver_orders", [id], booking.releaseCourier),
  getCourierConfig: read(
    "can_manage_connections",
    [],
    courier.getCourierConfig,
    couriers,
  ),
  testSteadfastConnection: read(
    "can_manage_connections",
    [maybe(z.object({ apiKey: secret.min(1), secretKey: secret.min(1) }))],
    courier.testSteadfastConnection,
    couriers,
  ),
  saveSteadfastApiCredentials: write(
    "can_manage_connections",
    [
      z.object({
        apiKey: secret.min(1),
        secretKey: secret.min(1),
        password,
      }),
    ],
    courier.saveSteadfastApiCredentials,
    { ...couriers, confirmsPassword: true },
  ),
  saveWebhookSettings: write(
    "can_manage_connections",
    [
      z.object({
        webhookSecret: secret.min(12, "Use a token of at least 12 characters."),
        password,
      }),
    ],
    courier.saveWebhookSettings,
    { ...couriers, confirmsPassword: true },
  ),
  rotateWebhookUrl: write(
    "can_manage_connections",
    [],
    courier.rotateWebhookUrl,
    couriers,
  ),
  disconnectSteadfastCourier: write(
    "can_manage_connections",
    [],
    courier.disconnectSteadfastCourier,
    couriers,
  ),
  syncSteadfastOrders: write(
    "can_deliver_orders",
    [],
    courier.syncSteadfastOrders,
    couriers,
  ),
  getRecentWebhookEvents: read(
    "can_manage_connections",
    [
      maybe(z.number().int().min(1).max(100_000)),
      maybe(z.number().int().min(1).max(50)),
    ],
    courier.getRecentWebhookEvents,
    couriers,
  ),

  // Orders taken in a chat
  getChatOrderStart: read(
    "can_add_orders",
    [maybe(id), maybe(id)],
    chatOrders.getChatOrderStart,
  ),
  searchOrderAddress: read(
    "can_add_orders",
    [long],
    businesses.searchAddressAutocomplete,
  ),
  createChatOrder: write(
    "can_add_orders",
    [
      z.object({
        id,
        contactId: id.nullable(),
        businessId: maybe(id),
        orderedAt: maybe(z.string().datetime()),
        customer: z.object({
          name: short.trim(),
          phone: maybe(z.string().max(60)),
          type: z.enum(["business", "person"]),
        }),
        fulfilment: z.enum(["delivery", "pickup", "dine_in"]),
        tableName: maybe(z.string().max(60)),
        address: maybe(long),
        pin: maybe(z.object({ latitude, longitude, area: maybe(short) })),
        saveAddress: maybe(z.boolean()),
        items,
        deliveryFeeBdt: maybe(money),
        note: maybe(long),
        neededAt: maybe(neededAt),
        payment: maybe(z.object(payment)),
        draft: maybe(z.object({ id, revision: z.number().int() })),
        allowShort: maybe(z.boolean()),
      }),
    ],
    chatOrders.createChatOrder,
  ),
  getOrderDrafts: read("can_add_orders", [], drafts.getOrderDrafts),
  getContactDraft: read("can_add_orders", [id], drafts.getContactDraft),
  rejectOrderDraft: write(
    "can_add_orders",
    [id, maybe(short)],
    drafts.rejectOrderDraft,
  ),

  // Chat
  getContactSales: read(
    ["can_view_customers", "can_view_orders"],
    [id],
    chat.getContactSales,
  ),
  getBusinessChat: read("can_view_customers", [id], chat.getBusinessChat),
  linkBusinessToContact: write(
    "can_edit_customers",
    [id, id],
    chat.linkBusinessToContact,
  ),
  unlinkContact: write("can_edit_customers", [id], chat.unlinkContact),
  createBusinessFromContact: write(
    "can_add_customers",
    [id, maybe(short)],
    chat.createBusinessFromContact,
  ),
};
