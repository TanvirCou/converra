import { API_BASE_URL } from "../lib/api/client";
import { answerInbox } from "./inbox";
import {
  estimateRoute,
  findProspects,
  locate,
  suggestAddresses,
} from "./places";
import * as reads from "./sales-reads";
import * as writes from "./sales-writes";
import { demoShop } from "../lib/demo";
import { DemoError, db, inTransaction, switchedOff } from "./store";

// biome-ignore lint/suspicious/noExplicitAny: each action knows its arguments
type Action = (...args: any[]) => unknown;

const { sales } = db;
const hasCourier = demoShop() !== "food";

const READS: Partial<Record<string, Action>> = {
  getBusinesses: reads.getBusinesses,
  getBusiness: reads.getBusiness,
  getBusinessFilterOptions: reads.getBusinessFilterOptions,
  getProducts: reads.getProducts,
  getProductPicture: reads.getProductPicture,
  getStock: reads.getStock,
  getStockHistory: reads.getStockHistory,
  getOrders: reads.getOrders,
  getOrder: reads.getOrder,
  getOrderBoard: reads.getOrderBoard,
  getOrderStages: () => sales.stages,
  getSalesSettings: () => sales.settings,
  getPaymentsReceived: reads.getPaymentsReceived,
  getCustomerDues: reads.getCustomerDues,
  getDeliveries: reads.getDeliveries,
  getDashboardKPIs: reads.getDashboardKPIs,
  getSalesToday: reads.getSalesToday,
  getContactSales: reads.getContactSales,
  getContactDraft: reads.getContactDraft,
  getOrderDrafts: reads.getOrderDrafts,
  getChatOrderStart: reads.getChatOrderStart,
  getBusinessChat: reads.getBusinessChat,
  getInvoiceLogo: () => ({ dataUrl: db.company.logoUrl ?? null }),
  getContactInvoices: reads.getContactInvoices,
  getOrderChat: reads.getOrderChat,
  getMapBusinesses: reads.getMapBusinesses,
  // Without keys the map is drawn from OpenStreetMap.
  getMapClientConfig: () => ({
    defaultEngine: "geoapify",
    googleBrowserKey: null,
    googleMapId: null,
    geoapifyKey: null,
  }),
  getMapSettings: () => ({
    defaultEngine: "geoapify",
    googleBrowserKey: "",
    googleMapId: "",
    geoapifyKey: "",
    hasGoogleServerKey: false,
    usesPlatformGoogleKey: false,
    usesPlatformGeoapifyKey: false,
  }),
  getGeospatialSyncStats: () => ({
    totalBusinesses: sales.businesses.length,
    osmLocatedCount: sales.businesses.filter((b) => b.latitude !== null).length,
    googleLocatedCount: 0,
    missingGoogleCount: sales.businesses.length,
    googleKeyConfigured: false,
    geoapifyKeyConfigured: false,
  }),
  // Food goes with the shop's own riders.
  getCourierReady: () => ({ ready: hasCourier }),
  getCourierConfig: () => ({
    provider: "steadfast",
    hasCredentials: hasCourier,
    apiKeyHint: hasCourier ? "••••demo" : null,
    webhookUrl: null,
    hasWebhookSecret: hasCourier,
    isActive: hasCourier,
    balance: hasCourier ? 1500 : null,
    lastSyncedAt: null,
    lastTestedAt: null,
  }),
  getRecentWebhookEvents: (page = 1, pageSize = 10) => ({
    events: [],
    total: 0,
    page,
    pageSize,
    totalPages: 1,
  }),
  searchAddressAutocomplete: suggestAddresses,
  searchOrderAddress: suggestAddresses,
  searchLocationSuggestions: (query: string) =>
    suggestAddresses(query).map((s) => ({
      placeId: s.placeId ?? "",
      latitude: s.latitude,
      longitude: s.longitude,
      formattedAddress: s.formatted,
    })),
  geocodeAddressAction: (_name: string, location: string) => {
    const found = locate(location);
    if (!found) {
      throw new DemoError(
        "The demo only knows areas of Dhaka and the names of districts.",
      );
    }
    return {
      success: true,
      latitude: found.latitude,
      longitude: found.longitude,
      formattedAddress: location,
      resolvedDistrict: found.district,
      providerUsed: "GEOAPIFY",
    };
  },
  fetchLiveRestaurantProspects: (at: {
    lat: number;
    lon: number;
    radiusMeters?: number;
  }) => {
    const prospects = findProspects(at.lat, at.lon, at.radiusMeters);
    return { prospects, total: prospects.length };
  },
  searchLivePlacesAcrossBD: (query: string) =>
    findProspects(23.7805, 90.4, 6000).filter((p) =>
      p.name.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  calculateGeoapifyRoute: estimateRoute,
};

const WRITES: Partial<Record<string, Action>> = {
  createBusiness: writes.createBusiness,
  updateBusiness: writes.updateBusiness,
  archiveBusiness: (id: string) => writes.setBusinessActive(id, false),
  restoreBusiness: (id: string) => writes.setBusinessActive(id, true),
  deleteBusiness: (id: string) => writes.deleteBusinesses([id]),
  bulkDeleteBusinesses: writes.deleteBusinesses,
  createProduct: writes.createProduct,
  updateProduct: writes.updateProduct,
  setProductAvailable: (id: string, isAvailable: boolean) =>
    writes.changeProduct(id, { isAvailable }),
  archiveProduct: (id: string) => writes.changeProduct(id, { isActive: false }),
  restoreProduct: (id: string) => writes.changeProduct(id, { isActive: true }),
  deleteProduct: (id: string) => writes.deleteProducts([id]),
  bulkDeleteProducts: writes.deleteProducts,
  changeStock: writes.changeStock,
  setLowStock: writes.setLowStock,
  stopCounting: writes.stopCounting,
  saveRider: writes.saveRider,
  setRiderActive: writes.setRiderActive,
  createRiderLink: writes.createRiderLink,
  receiveRiderCash: writes.receiveRiderCash,
  assignRider: writes.assignRider,
  updateDelivery: writes.updateDelivery,
  createChatOrder: writes.createChatOrder,
  updateOrder: writes.updateOrder,
  cancelOrder: writes.cancelOrder,
  deleteOrder: (id: string) => writes.deleteOrders([id]),
  bulkDeleteOrders: writes.deleteOrders,
  setOrderStage: writes.setOrderStage,
  saveOrderStages: writes.saveOrderStages,
  saveSalesSettings: writes.saveSalesSettings,
  rejectOrderDraft: writes.rejectOrderDraft,
  recordPayment: writes.recordPayment,
  receiveCustomerPayment: writes.receiveCustomerPayment,
  voidPayment: writes.voidPayment,
  issueInvoice: writes.issueInvoice,
  bookCourier: writes.bookCourier,
  releaseCourier: writes.releaseCourier,
  linkBusinessToContact: writes.linkBusinessToContact,
  unlinkContact: writes.unlinkContact,
  createBusinessFromContact: writes.createBusinessFromContact,
};

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** A photo stays in this browser, so a chat can show it. */
async function keepPhoto(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 5_000_000) {
    throw switchedOff("Sending files other than photos up to 5 MB");
  }
  let bytes = "";
  for (const byte of new Uint8Array(await file.arrayBuffer())) {
    bytes += String.fromCharCode(byte);
  }
  return {
    success: true,
    mediaUrl: `data:${file.type};base64,${btoa(bytes)}`,
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
  };
}

/** What the server would have answered. `url` starts after the API's address. */
export async function answerDemo(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const { pathname: path, searchParams: query } = new URL(url, "http://demo");
  const method = init.method ?? "GET";
  try {
    const body =
      typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const file = init.body instanceof FormData ? init.body.get("file") : null;
    if (path === "/media/upload" && file instanceof File) {
      return answer(await keepPhoto(file));
    }
    if (init.body && body === undefined) throw switchedOff("Sending files");

    const name = path.match(/^\/sales\/actions\/(\w+)$/)?.[1];
    if (name) {
      // Missing arguments arrive as null.
      const args = ((body?.args ?? []) as unknown[]).map(
        (arg) => arg ?? undefined,
      );
      const read = READS[name];
      if (read) return answer(read(...args));
      const write = WRITES[name];
      if (!write) throw switchedOff();
      return answer(inTransaction(() => write(...args)));
    }

    const rider = path.match(/^\/rider\/[^/]+(?:\/orders\/([^/]+))?$/);
    if (rider) {
      const secret = new Headers(init.headers)
        .get("Authorization")
        ?.replace("Bearer ", "");
      const { id } = reads.rider(secret ?? "");
      if (!rider[1]) return answer(reads.getRiderDay(id));
      return answer(inTransaction(() => writes.updateDelivery(rider[1], body)));
    }
    return answer(answerInbox({ method, path, query, body }));
  } catch (error) {
    if (!(error instanceof DemoError)) throw error;
    const { message, status, extra } = error;
    return answer(
      { success: false, error: message, message, ...extra },
      status,
    );
  }
}

/** From here on the app's own API calls never leave the browser. */
export function installDemo() {
  const realFetch = window.fetch.bind(window);
  const demoFetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.startsWith(API_BASE_URL)
      ? answerDemo(url.slice(API_BASE_URL.length), init)
      : realFetch(input, init);
  };
  window.fetch = demoFetch as typeof fetch;
}
