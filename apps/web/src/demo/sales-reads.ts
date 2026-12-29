import {
  BUSINESS_TYPES,
  type BusinessFilters,
  type BusinessListItem,
  byDue,
  type ChatOrderStart,
  type ContactSalesSummary,
  type CustomerDues,
  type DashboardKPIData,
  type Deliveries,
  type DeliveryStop,
  draftTotal,
  findChoice,
  type InvoiceChoice,
  isSoldOut,
  type MapBusiness,
  matchesCustomer,
  type OrderBoard,
  type OrderCourier,
  type OrderDraft,
  type OrderDraftList,
  type OrderFilters,
  type OrderRider,
  orderBalance,
  PAYMENTS_PAGE_SIZE,
  type PaymentPeriod,
  type PaymentsReceived,
  paymentsPage,
  productUnitPrice,
  type RiderDay,
  type SalesToday,
  type StockMovement,
  type StockOverview,
} from "@converra/shared";
import {
  type Business,
  type Contact,
  DemoError,
  type Draft,
  dayOf,
  db,
  lastTen,
  memberName,
  money,
  type Order,
  type OrderLine,
  type Payment,
  shopName,
  sum,
} from "./store";

/*
 * The sales screens' reads, with the rules of apps/api/src/services/sales.
 * Change a rule there and it has to change here too.
 */

const { sales } = db;

// ── Lookups ─────────────────────────────────────────────────────────────────

const find = <T extends { id: string }>(
  rows: T[],
  id: string | null | undefined,
  what: string,
): T => {
  const row = rows.find((r) => r.id === id);
  if (!row) throw new DemoError(`${what} not found.`, 404);
  return row;
};
export const business = (id: string) => find(sales.businesses, id, "Business");
export const product = (id: string) => find(sales.products, id, "Product");
export const order = (id: string) => find(sales.orders, id, "Order");
export const rider = (id: string) => find(sales.riders, id, "Rider");
export const contact = (id: string) => find(db.contacts, id, "Contact");

const newestFirst = (a: Order, b: Order) =>
  (b.orderedAt ?? "").localeCompare(a.orderedAt ?? "") ||
  b.createdAt.localeCompare(a.createdAt);
export const ordersOf = (businessId: string) =>
  sales.orders.filter((o) => o.businessId === businessId).sort(newestFirst);
const areaOf = (b: Business) => b.area || b.district || "Unspecified";

export const stageOf = (o: Pick<Order, "status" | "stageId">) => {
  const matching = sales.stages.filter((stage) => stage.status === o.status);
  return matching.find((s) => s.id === o.stageId) ?? matching[0] ?? null;
};

export const paidOn = (orderId: string) =>
  money(
    sum(
      sales.payments.filter((p) => p.orderId === orderId && !p.voidedAt),
      (p) => (p.kind === "refund" ? -p.amountBdt : p.amountBdt),
    ),
  );
export const balanceOf = (o: Order, tracksPayment = o.tracksPayment) =>
  orderBalance({
    status: o.status,
    totalBdt: o.totalAmountBdt,
    paidBdt: paidOn(o.id),
    tracksPayment,
  });

const riderOf = (o: Order): OrderRider | null =>
  o.riderId && o.riderStatus
    ? {
        id: o.riderId,
        name: rider(o.riderId).name,
        status: o.riderStatus,
        note: o.riderNote,
        at: o.riderAt,
      }
    : null;
const courierOf = (o: Order): OrderCourier | null =>
  o.consignmentId
    ? {
        state: "booked",
        consignmentId: o.consignmentId,
        trackingCode: o.trackingCode,
        status: o.sourceStatusRaw,
        collectBdt: o.codAmount,
      }
    : null;

const lineName = (line: OrderLine, fallback = "Item") =>
  line.name ||
  sales.products.find((p) => p.id === line.productId)?.name ||
  fallback;
const shortLines = (o: Order) =>
  o.items.map((line) => ({
    id: line.id,
    name: lineName(line),
    quantity: line.quantity,
    note: line.note,
  }));
const numberOf = (o: Order) => o.externalOrderId ?? o.id.slice(0, 8);

// ── Businesses ──────────────────────────────────────────────────────────────

const has = (value: string | null, q: string) =>
  (value ?? "").toLowerCase().includes(q);

function filterBusinesses(filters: BusinessFilters = {}) {
  const q = filters.q?.trim().toLowerCase();
  const color = filters.orderColor;
  return sales.businesses.filter((b) => {
    if (filters.isActive !== undefined && b.isActive !== filters.isActive) {
      return false;
    }
    for (const key of ["category", "area", "district"] as const) {
      const wanted = filters[key]?.trim();
      if (wanted && wanted !== "ALL" && b[key] !== wanted) return false;
    }
    if (
      q &&
      ![b.name, b.phoneRaw, b.contactName, b.address, b.area].some((value) =>
        has(value, q),
      )
    ) {
      return false;
    }
    if (!color || color === "ALL") return true;
    const orders = ordersOf(b.id);
    if (color === "YELLOW") return orders.some((o) => o.status === "PENDING");
    return orders.length > 0 === (color === "GREEN");
  });
}

export function getBusinesses(filters?: BusinessFilters): BusinessListItem[] {
  return filterBusinesses(filters)
    .map((b) => {
      const orders = ordersOf(b.id);
      const latest = orders.find((o) => o.orderedAt)?.orderedAt;
      return {
        id: b.id,
        name: b.name,
        category: b.category,
        area: b.area,
        district: b.district,
        contactName: b.contactName,
        phoneRaw: b.phoneRaw,
        phoneNormalized: b.phoneRaw,
        address: b.address,
        latitude: b.latitude,
        longitude: b.longitude,
        coordinateSource: b.coordinateSource,
        isActive: b.isActive,
        orderCount: orders.length,
        customerType: b.customerType,
        isGreen: true,
        createdAt: b.createdAt,
        latestOrderTime: latest ? Date.parse(latest) : null,
      };
    })
    .sort(
      (a, b) =>
        (b.latestOrderTime ?? 0) - (a.latestOrderTime ?? 0) ||
        b.createdAt.localeCompare(a.createdAt),
    );
}

export function getBusiness(id: string) {
  const b = sales.businesses.find((row) => row.id === id);
  if (!b) return null;
  const orders = ordersOf(id);
  return {
    ...b,
    phoneNormalized: b.phoneRaw,
    osmLatitude: null,
    osmLongitude: null,
    osmFormattedAddress: null,
    googleLatitude: null,
    googleLongitude: null,
    googleFormattedAddress: null,
    customLatitude: b.latitude,
    customLongitude: b.longitude,
    updatedAt: b.createdAt,
    orderCount: orders.length,
    isGreen: b.isActive,
    orders: orders.map((o) => ({
      id: o.id,
      externalOrderId: o.externalOrderId,
      orderedAt: o.orderedAt,
      status: o.status,
      stage: stageOf(o),
      source: o.source,
      totalBdt: o.totalAmountBdt,
      balance: balanceOf(o),
      items: o.items.map((line) => ({
        id: line.id,
        name: lineName(line, "Unspecified Item"),
        quantity: line.quantity,
        unitPriceBdt: line.unitPriceBdt,
        totalBdt: line.quantity * line.unitPriceBdt,
      })),
    })),
  };
}

export function getBusinessFilterOptions() {
  const distinct = (key: "category" | "area" | "district") =>
    [
      ...new Set(
        sales.businesses.flatMap((b) => {
          const value = b[key];
          return value ? [value] : [];
        }),
      ),
    ].sort();
  return {
    categories: distinct("category"),
    areas: distinct("area"),
    districts: distinct("district"),
  };
}

// ── Products and stock ──────────────────────────────────────────────────────

export function getProducts(params: { q?: string; isActive?: boolean } = {}) {
  const q = params.q?.trim().toLowerCase();
  return sales.products
    .filter(
      (p) =>
        (params.isActive === undefined || p.isActive === params.isActive) &&
        (!q || has(p.name, q) || has(p.sku, q)),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ stockSince: _since, ...p }) => ({
      ...p,
      orderItemCount: sum(
        sales.orders,
        (o) => o.items.filter((line) => line.productId === p.id).length,
      ),
    }));
}

export function getProductPicture(id: string) {
  const dataUrl = sales.products.find((p) => p.id === id)?.imageUrl;
  if (!dataUrl) {
    throw new DemoError("This product has no picture any more.", 404);
  }
  return { dataUrl };
}

export function getStock(): StockOverview {
  const counted: StockOverview["counted"] = [];
  const uncounted: StockOverview["uncounted"] = [];
  for (const p of getProducts({ isActive: true })) {
    const { id, name, unit, stockQty, lowStockQty } = p;
    if (stockQty === null) uncounted.push({ id, name, unit });
    else {
      const isLow = stockQty <= (lowStockQty ?? 0);
      counted.push({ id, name, unit, stockQty, lowStockQty, isLow });
    }
  }
  counted.sort((a, b) => Number(b.isLow) - Number(a.isLow));
  return { counted, uncounted };
}

export const getStockHistory = (productId: string): StockMovement[] =>
  sales.movements
    .filter((m) => m.productId === productId)
    .reverse()
    .slice(0, 100)
    .map((m) => ({
      id: m.id,
      kind: m.kind,
      quantity: m.quantity,
      stockAfter: m.stockAfter,
      orderId: m.orderId,
      orderNumber:
        sales.orders.find((o) => o.id === m.orderId)?.externalOrderId ?? null,
      note: m.note,
      by: memberName(m.createdBy),
      createdAt: m.createdAt,
    }));

// ── Orders ──────────────────────────────────────────────────────────────────

export function getOrders(params: OrderFilters = {}) {
  const q = params.q?.trim().toLowerCase();
  return sales.orders
    .map((o) => ({ o, b: business(o.businessId) }))
    .filter(
      ({ o, b }) =>
        (!params.businessId || o.businessId === params.businessId) &&
        (!params.status ||
          params.status === "ALL" ||
          o.status === params.status) &&
        (!q || [o.externalOrderId, b.name, b.area].some((v) => has(v, q))),
    )
    .sort((x, y) => newestFirst(x.o, y.o))
    .map(({ o, b }) => ({
      id: o.id,
      externalOrderId: o.externalOrderId,
      businessId: o.businessId,
      businessName: b.name,
      businessArea: areaOf(b),
      orderedAt: o.orderedAt,
      status: o.status,
      stage: stageOf(o),
      deliveryFeeBdt: o.deliveryFeeBdt,
      source: o.source,
      itemCount: o.items.length,
      totalBdt: o.totalAmountBdt,
      balance: balanceOf(o),
      neededAt: o.neededAt,
      items: o.items.map((line) => ({
        id: line.id,
        productId: line.productId,
        name: lineName(line),
        quantity: line.quantity,
        unitPriceBdt: line.unitPriceBdt,
        choices: line.choices,
        note: line.note,
      })),
    }));
}

export function getOrderBoard(): OrderBoard {
  const open = sales.orders.filter((o) => o.status === "PENDING").sort(byDue);
  return {
    total: open.length,
    orders: open.slice(0, 100).map((o) => ({
      id: o.id,
      orderNumber: numberOf(o),
      customerName: business(o.businessId).name,
      contactId: o.contactId,
      status: o.status,
      stage: stageOf(o),
      fulfilment: o.fulfilment,
      tableName: o.tableName,
      note: o.note,
      neededAt: o.neededAt,
      createdAt: o.createdAt,
      items: shortLines(o),
      balance: balanceOf(o),
      rider: riderOf(o),
    })),
  };
}

const recordedBy = (p: Payment) =>
  p.riderId ? rider(p.riderId).name : memberName(p.createdBy);

export function getOrder(id: string) {
  const o = sales.orders.find((row) => row.id === id);
  if (!o) return null;
  const b = business(o.businessId);
  return {
    id: o.id,
    externalOrderId: o.externalOrderId,
    businessId: o.businessId,
    business: {
      id: b.id,
      name: b.name,
      category: b.category,
      area: b.area,
      district: b.district,
      address: b.address,
      phoneRaw: b.phoneRaw,
      contactName: b.contactName,
      latitude: b.latitude,
      longitude: b.longitude,
      osmLatitude: null,
      osmLongitude: null,
      osmFormattedAddress: null,
    },
    orderedAt: o.orderedAt,
    status: o.status,
    stage: stageOf(o),
    fulfilment: o.fulfilment,
    tableName: o.tableName,
    deliveryPhone: o.deliveryPhone,
    deliveryAddress: o.deliveryAddress,
    deliveryFeeBdt: o.deliveryFeeBdt,
    note: o.note,
    neededAt: o.neededAt,
    rider: riderOf(o),
    source: o.source,
    consignmentId: o.consignmentId,
    trackingCode: o.trackingCode,
    courier: courierOf(o),
    items: o.items.map((line) => {
      const sold = sales.products.find((p) => p.id === line.productId);
      return {
        id: line.id,
        productId: line.productId,
        sourceProductName: line.name,
        productName: sold?.name,
        productSku: sold?.sku ?? null,
        quantity: line.quantity,
        unitPriceBdt: line.unitPriceBdt,
        lineTotal: line.quantity * line.unitPriceBdt,
        choices: line.choices,
        note: line.note,
      };
    }),
    totalBdt: o.totalAmountBdt,
    balance: balanceOf(o),
    payments: sales.payments
      .filter((p) => p.orderId === id)
      .map((p) => ({
        id: p.id,
        kind: p.kind,
        amountBdt: p.amountBdt,
        method: p.method,
        reference: p.reference,
        note: p.note,
        recordedBy: recordedBy(p),
        createdAt: p.createdAt,
        voided: p.voidedAt !== null,
      })),
    invoiceNumber: o.invoiceNumber,
    invoicedAt: o.invoicedAt,
  };
}

// ── Payments ────────────────────────────────────────────────────────────────

function isInPeriod(at: string, period: PaymentPeriod) {
  const today = dayOf(new Date());
  const day = dayOf(at);
  if (period === "today") return day === today;
  if (period === "month") return day.slice(0, 7) === today.slice(0, 7);
  const monday = new Date(`${today}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return day >= monday.toISOString().slice(0, 10);
}

export const cashOf = (riderId: string) =>
  money(
    sum(
      sales.payments.filter(
        (p) => p.riderId === riderId && !p.handedOverAt && !p.voidedAt,
      ),
      (p) => p.amountBdt,
    ),
  );

const pageOf = <T>(rows: T[], page: number) =>
  rows.slice((page - 1) * PAYMENTS_PAGE_SIZE, page * PAYMENTS_PAGE_SIZE);

export function getPaymentsReceived(
  period: PaymentPeriod,
  asked: number,
): PaymentsReceived {
  const recent = sales.payments
    .filter((p) => !p.voidedAt && isInPeriod(p.createdAt, period))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const page = paymentsPage(asked, recent.length);
  const methods = new Map<string, PaymentsReceived["methods"][number]>();
  for (const { method, kind, amountBdt } of recent) {
    const entry = methods.get(method) ?? {
      method,
      receivedBdt: 0,
      refundedBdt: 0,
    };
    if (kind === "payment") {
      entry.receivedBdt = money(entry.receivedBdt + amountBdt);
    } else entry.refundedBdt = money(entry.refundedBdt + amountBdt);
    methods.set(method, entry);
  }
  return {
    methods: [...methods.values()],
    payments: pageOf(recent, page).map((p) => {
      const o = order(p.orderId);
      return {
        id: p.id,
        kind: p.kind,
        amountBdt: p.amountBdt,
        method: p.method,
        reference: p.reference,
        createdAt: p.createdAt,
        recordedBy: recordedBy(p),
        orderId: o.id,
        orderNumber: numberOf(o),
        customerName: business(o.businessId).name,
      };
    }),
    page,
    paymentCount: recent.length,
    withRidersBdt: money(sum(sales.riders, (r) => cashOf(r.id))),
  };
}

export function getCustomerDues(search = "", asked = 1): CustomerDues {
  const customers = new Map<string, CustomerDues["customers"][number]>();
  for (const o of sales.orders) {
    const { dueBdt, refundBdt } = balanceOf(o);
    if (!dueBdt && !refundBdt) continue;
    const b = business(o.businessId);
    const entry = customers.get(b.id) ?? {
      businessId: b.id,
      name: b.name,
      phone: b.phoneRaw,
      dueBdt: 0,
      refundBdt: 0,
      orderCount: 0,
      oldestDueAt: null,
    };
    entry.dueBdt = money(entry.dueBdt + dueBdt);
    entry.refundBdt = money(entry.refundBdt + refundBdt);
    if (dueBdt > 0) {
      entry.orderCount++;
      const at = o.orderedAt ?? o.createdAt;
      if (!entry.oldestDueAt || at < entry.oldestDueAt) entry.oldestDueAt = at;
    }
    customers.set(b.id, entry);
  }
  const owing = [...customers.values()].sort(
    (a, b) =>
      b.dueBdt - a.dueBdt ||
      b.refundBdt - a.refundBdt ||
      a.businessId.localeCompare(b.businessId),
  );
  const found = search.trim()
    ? owing.filter((customer) => matchesCustomer(search, customer))
    : owing;
  const page = paymentsPage(asked, found.length);
  return {
    totalDueBdt: money(sum(owing, (c) => c.dueBdt)),
    totalRefundBdt: money(sum(owing, (c) => c.refundBdt)),
    page,
    customerCount: found.length,
    customers: pageOf(found, page),
  };
}

// ── Deliveries ──────────────────────────────────────────────────────────────

export const readStops = (riderId?: string): DeliveryStop[] =>
  sales.orders
    .filter(
      (o) =>
        o.status === "PENDING" &&
        (riderId
          ? o.riderId === riderId &&
            (o.riderStatus === "assigned" || o.riderStatus === "on_way")
          : o.riderId || (o.fulfilment === "delivery" && !o.consignmentId)),
    )
    .sort(byDue)
    .map((o) => {
      const b = business(o.businessId);
      const address = o.deliveryAddress ?? b.address;
      return {
        id: o.id,
        orderNumber: numberOf(o),
        customerName: b.name,
        phone: o.deliveryPhone ?? b.phoneRaw,
        address,
        pin:
          address === b.address && b.latitude !== null && b.longitude !== null
            ? { latitude: b.latitude, longitude: b.longitude }
            : null,
        items: shortLines(o),
        note: o.note,
        neededAt: o.neededAt,
        collectBdt: o.tracksPayment ? balanceOf(o).dueBdt : null,
        createdAt: o.createdAt,
        rider: o.riderStatus === "delivered" ? null : riderOf(o),
        courierUnsure: false,
      };
    });

const deliveredToday = (riderId: string) =>
  sales.orders.filter(
    (o) =>
      o.riderId === riderId &&
      o.riderStatus === "delivered" &&
      o.riderAt &&
      isInPeriod(o.riderAt, "today"),
  ).length;

export function getDeliveries(): Deliveries {
  const orders = readStops();
  return {
    riders: [...sales.riders]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((r) => ({
        ...r,
        openCount: orders.filter(
          (o) => o.rider?.id === r.id && o.rider.status !== "failed",
        ).length,
        deliveredToday: deliveredToday(r.id),
        cashBdt: cashOf(r.id),
      })),
    orders,
  };
}

export const getRiderDay = (riderId: string): RiderDay => ({
  shopName: sales.settings.invoice.name ?? shopName,
  riderName: rider(riderId).name,
  deliveredToday: deliveredToday(riderId),
  cashBdt: cashOf(riderId),
  stops: readStops(riderId),
});

// ── Chat ────────────────────────────────────────────────────────────────────

/** The business linked to a contact, or an unlinked one with its phone. */
export function businessOfContact(c: Contact) {
  const phone = lastTen(c.phone);
  return (
    sales.businesses.find((b) => b.contactId === c.id) ??
    sales.businesses.find(
      (b) => !b.contactId && phone !== null && lastTen(b.phoneRaw) === phone,
    ) ??
    null
  );
}

export function getBusinessChat(businessId: string) {
  const b = business(businessId);
  const phone = lastTen(b.phoneRaw);
  const chat = b.contactId
    ? db.contacts.find((c) => c.id === b.contactId)
    : db.contacts.find((c) => phone !== null && lastTen(c.phone) === phone);
  return { contactId: chat?.id ?? null };
}

export function getOrderChat(orderId: string) {
  const o = order(orderId);
  return o.contactId
    ? { contactId: o.contactId }
    : getBusinessChat(o.businessId);
}
export function getContactInvoices(
  contactId: string,
  orderId?: string,
): InvoiceChoice[] {
  const b = businessOfContact(contact(contactId));
  return sales.orders
    .filter(
      (o) =>
        (o.contactId === contactId || (b && o.businessId === b.id)) &&
        (o.invoiceNumber !== null ||
          (Boolean(o.totalAmountBdt) &&
            o.status !== "CANCELLED" &&
            o.status !== "RETURNED")) &&
        (!orderId || o.id === orderId),
    )
    .sort(newestFirst)
    .slice(0, 20)
    .map((o) => ({
      id: o.id,
      orderNumber: o.externalOrderId ?? o.id.slice(0, 8),
      orderedAt: o.orderedAt,
      totalBdt: o.totalAmountBdt,
      invoiceNumber: o.invoiceNumber,
      balance: balanceOf(o),
    }));
}
export function getContactSales(contactId: string): ContactSalesSummary {
  const b = businessOfContact(contact(contactId));
  const orders = b ? ordersOf(b.id) : [];
  return {
    business: b && {
      id: b.id,
      name: b.name,
      area: b.area,
      district: b.district,
      isActive: b.isActive,
      linked: b.contactId !== null,
    },
    orderCount: orders.length,
    completedRevenueBdt: b
      ? sum(
          orders.filter((o) => o.status === "COMPLETED"),
          (o) => o.totalAmountBdt ?? 0,
        )
      : null,
    dueBdt: money(sum(orders, (o) => balanceOf(o).dueBdt)),
    recentOrders: orders.slice(0, 3).map((o) => ({
      id: o.id,
      externalOrderId: o.externalOrderId,
      orderedAt: o.orderedAt,
      status: o.status,
      stage: stageOf(o),
      totalBdt: o.totalAmountBdt,
      balance: balanceOf(o),
    })),
  };
}

const toDraft = (draft: Draft): OrderDraft => {
  const {
    status: _status,
    orderId: _orderId,
    reason: _reason,
    decidedAt: _decidedAt,
    ...rest
  } = draft;
  return { ...rest, totalBdt: draftTotal(draft) };
};
const openDraft = (contactId: string) => {
  const draft = sales.drafts.find(
    (d) => d.contactId === contactId && d.status === "open",
  );
  return draft ? toDraft(draft) : null;
};
export const getContactDraft = (contactId: string) => ({
  draft: openDraft(contactId),
});
export const getOrderDrafts = (): OrderDraftList => ({
  open: sales.drafts
    .filter((d) => d.status === "open")
    .map((d) => ({ ...toDraft(d), contactName: contact(d.contactId).name })),
  decided: sales.drafts.flatMap((d) =>
    d.status === "open"
      ? []
      : {
          id: d.id,
          contactId: d.contactId,
          contactName: contact(d.contactId).name,
          status: d.status,
          reason: d.reason,
          orderId: d.orderId,
          orderNumber:
            sales.orders.find((o) => o.id === d.orderId)?.externalOrderId ??
            null,
          decidedAt: d.decidedAt ?? d.updatedAt,
        },
  ),
});

export function getChatOrderStart(
  contactId?: string,
  businessId?: string,
): ChatOrderStart {
  const c = contactId ? contact(contactId) : null;
  const b = c ? businessOfContact(c) : businessId ? business(businessId) : null;
  const products = getProducts({ isActive: true });
  const last = b
    ? sales.orders
        .filter(
          (o) =>
            o.businessId === b.id &&
            o.status !== "CANCELLED" &&
            o.items.length > 0,
        )
        .sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]
    : undefined;
  const again = (last?.items ?? []).flatMap((line) => {
    const p = products.find((row) => row.id === line.productId);
    const isOffered =
      p &&
      !isSoldOut(p) &&
      line.choices.every((choice) => findChoice(p.options, choice));
    if (line.productId && !isOffered) return [];
    return {
      productId: line.productId,
      sourceProductName: lineName(line),
      quantity: line.quantity,
      unitPriceBdt:
        (p && productUnitPrice(p, line.choices, line.quantity)) ??
        line.unitPriceBdt,
      choices: line.choices,
    };
  });
  return {
    customer: {
      businessId: b?.id ?? null,
      name: b?.name ?? c?.name ?? "",
      phone: b?.phoneRaw ?? c?.phone ?? null,
      address: b?.address ?? null,
      type:
        b?.customerType ??
        BUSINESS_TYPES[sales.settings.businessType ?? "general"].newCustomer,
      hasPin: Boolean(b && b.latitude !== null),
    },
    settings: sales.settings,
    products,
    lastOrder:
      last && again.length > 0
        ? {
            fulfilment: last.fulfilment,
            deliveryFeeBdt: last.deliveryFeeBdt,
            items: again,
          }
        : null,
    draft: c ? openDraft(c.id) : null,
  };
}

// ── Map ─────────────────────────────────────────────────────────────────────

export function getMapBusinesses(filters: BusinessFilters = {}) {
  const businesses = filterBusinesses({ ...filters, isActive: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b): MapBusiness => {
      const orders = ordersOf(b.id);
      const open = orders.filter((o) => o.status === "PENDING");
      return {
        id: b.id,
        name: b.name,
        category: b.category,
        area: b.area,
        district: b.district,
        address: b.address,
        phoneRaw: b.phoneRaw,
        latitude: b.latitude,
        longitude: b.longitude,
        customLatitude: b.latitude,
        customLongitude: b.longitude,
        coordinateSource: b.coordinateSource,
        isLocated: b.latitude !== null,
        orderCount: orders.length,
        openOrderCount: open.length,
        openOrderStage: open[0] ? (stageOf(open[0])?.name ?? null) : null,
        markerColor: open.length > 0 ? "yellow" : "green",
      };
    });
  const locatedBusinesses = businesses.filter((b) => b.isLocated);
  const unlocatedBusinesses = businesses.filter((b) => !b.isLocated);
  const colored = (color: string) =>
    businesses.filter((b) => b.markerColor === color).length;
  return {
    businesses,
    locatedBusinesses,
    unlocatedBusinesses,
    totalCount: businesses.length,
    locatedCount: locatedBusinesses.length,
    unlocatedCount: unlocatedBusinesses.length,
    greenCount: colored("green"),
    yellowCount: colored("yellow"),
  };
}

// ── Dashboard ───────────────────────────────────────────────────────────────

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const share = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
const revenueOf = (orders: Order[]) =>
  sum(orders, (o) => o.totalAmountBdt ?? 0);
const completed = (orders: Order[]) =>
  orders.filter((o) => o.status === "COMPLETED");

function groupOrders(keyOf: (o: Order) => string) {
  const groups = new Map<string, Order[]>();
  for (const o of sales.orders) {
    const key = keyOf(o);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return groups;
}

export function getSalesToday(): SalesToday {
  const today = dayOf(new Date());
  const sold = sales.orders.filter(
    (o) =>
      o.status !== "CANCELLED" &&
      o.status !== "RETURNED" &&
      dayOf(o.orderedAt ?? o.createdAt) === today,
  );
  return {
    soldTodayBdt: revenueOf(sold),
    openOrders: getOrderBoard().total,
    dueBdt: getCustomerDues().totalDueBdt,
    aiOrders: getOrderDrafts().open.length,
  };
}

export function getDashboardKPIs(): DashboardKPIData {
  const { orders } = sales;
  const active = sales.businesses.filter((b) => b.isActive);
  const byStatus = groupOrders((o) => o.status);
  const done = byStatus.get("COMPLETED") ?? [];
  const totalRevenue = revenueOf(done);
  const buying = active.filter((b) => ordersOf(b.id).length > 0).length;
  const months = groupOrders((o) =>
    o.orderedAt ? dayOf(o.orderedAt).slice(0, 7) : "",
  );
  months.delete("");
  const districts = [
    ...groupOrders((o) => business(o.businessId).district?.trim() || "Other"),
  ]
    .map(([district, rows]) => ({
      district,
      revenue: revenueOf(completed(rows)),
      orders: rows.length,
    }))
    .sort((a, b) => b.revenue - a.revenue);
  const rest = districts.slice(7);
  const others = {
    district: "Others",
    revenue: sum(rest, (d) => d.revenue),
    orders: sum(rest, (d) => d.orders),
  };
  const statuses = [
    ...new Set(["COMPLETED", "PENDING", "CANCELLED", ...byStatus.keys()]),
  ];
  return {
    isAdmin: true,
    userRole: "owner",
    totalBusinesses: active.length,
    totalProducts: sales.products.filter((p) => p.isActive).length,
    totalOrders: orders.length,
    completedOrdersCount: done.length,
    pendingRevenue: revenueOf(byStatus.get("PENDING") ?? []),
    totalRevenue,
    avgOrderValue: done.length > 0 ? Math.round(totalRevenue / done.length) : 0,
    greenBusinesses: buying,
    redBusinesses: active.length - buying,
    unlocatedBusinesses: active.filter((b) => b.latitude === null).length,
    monthlyTrend: [...months]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([key, rows]) => ({
        key,
        label: `${MONTHS[Number(key.slice(5)) - 1]} '${key.slice(2, 4)}`,
        revenue: revenueOf(completed(rows)),
        orders: rows.length,
      })),
    districtSales: [
      ...districts.slice(0, 7),
      ...(others.revenue > 0 ? [others] : []),
    ].map((d) => ({ ...d, percentage: share(d.revenue, totalRevenue) })),
    statusBreakdown: statuses.map((status) => {
      const rows = byStatus.get(status) ?? [];
      return {
        status,
        count: rows.length,
        revenue: revenueOf(rows),
        percentage: share(rows.length, orders.length),
      };
    }),
    recentOrders: [...orders]
      .sort(newestFirst)
      .slice(0, 5)
      .map((o) => {
        const b = business(o.businessId);
        return {
          id: o.id,
          externalOrderId: o.externalOrderId,
          businessName: b.name,
          businessArea: areaOf(b),
          orderedAt: o.orderedAt,
          status: o.status,
          itemCount: o.items.length,
          totalBdt: o.totalAmountBdt ?? 0,
        };
      }),
  };
}
