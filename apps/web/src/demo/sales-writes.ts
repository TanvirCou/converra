import {
  BUSINESS_TYPES,
  type BusinessInput,
  type ChatOrderInput,
  type ChatOrderResult,
  type CourierBookingInput,
  type OrderItemInput,
  type OrderStageInput,
  type PaymentInput,
  type ProductInput,
  type SalesSettings,
  type StockInput,
  type UpdateOrderInput,
} from "@converra/shared";
import { locate } from "./places";
import {
  balanceOf,
  business,
  businessOfContact,
  cashOf,
  contact,
  order,
  product,
  readStops,
  rider,
  stageOf,
} from "./sales-reads";
import {
  type Business,
  DemoError,
  dayOf,
  db,
  lastTen,
  me,
  money,
  now,
  ORDER,
  type Order,
  type OrderLine,
  sum,
  text,
} from "./store";

/* The sales screens' writes, with the rules of apps/api/src/services/sales. */

const { sales } = db;
const done = { success: true };
const taka = (amount: number) => `৳${amount.toLocaleString("en-US")}`;
const newId = () => crypto.randomUUID();
const quantityOf = (value: number) => Math.round(value * 1000) / 1000;

// ── Stock ───────────────────────────────────────────────────────────────────

/** Bring the stock in line with these orders, after they changed. */
function settleStock(
  orders: Order[],
  options: { allowShort?: boolean; deleting?: boolean } = {},
) {
  const short: string[] = [];
  for (const p of sales.products) {
    const since = p.stockSince;
    if (!since) continue;
    for (const o of orders) {
      if (o.createdAt < since) continue;
      const holds =
        !options.deleting &&
        o.status !== "CANCELLED" &&
        o.status !== "RETURNED" &&
        (!o.orderedAt || dayOf(o.orderedAt) >= dayOf(since));
      const wanted = holds
        ? sum(
            o.items.filter((line) => line.productId === p.id),
            (line) => line.quantity,
          )
        : 0;
      const moved = sum(
        sales.movements.filter(
          (m) => m.orderId === o.id && m.productId === p.id,
        ),
        (m) => m.quantity,
      );
      const change = quantityOf(-wanted - moved);
      if (change === 0) continue;
      const before = p.stockQty ?? 0;
      p.stockQty = quantityOf(before + change);
      if (change < 0 && p.stockQty < 0) {
        short.push(`${p.name} (${Math.max(0, before)} left)`);
      }
      sales.movements.push({
        id: newId(),
        productId: p.id,
        kind: "order",
        quantity: change,
        stockAfter: p.stockQty,
        orderId: o.id,
        note: options.deleting ? "Order deleted" : null,
        createdBy: me.id,
        createdAt: now(),
      });
    }
  }
  if (short.length > 0 && !options.allowShort) {
    throw new DemoError(`Not enough in stock: ${short.join(", ")}.`, 409, {
      short: true,
    });
  }
}

export function changeStock(input: StockInput) {
  const p = product(input.productId);
  const quantity = quantityOf(input.quantity);
  const before = p.stockQty;
  if (sales.movements.some((m) => m.id === input.id)) {
    return { ...done, stockQty: before };
  }
  if (input.kind !== "count") {
    if (before === null) throw new DemoError("Count this product first.", 409);
    if (quantity <= 0) throw new DemoError("Enter a quantity.");
    if (input.kind === "lost" && quantity > before) {
      throw new DemoError(`Only ${Math.max(0, before)} ${p.name} in stock.`);
    }
  }
  const change =
    input.kind === "count"
      ? quantityOf(quantity - (before ?? 0))
      : input.kind === "lost"
        ? -quantity
        : quantity;
  p.stockQty = quantityOf((before ?? 0) + change);
  p.stockSince ??= now();
  sales.movements.push({
    id: input.id,
    productId: p.id,
    kind: input.kind,
    quantity: change,
    stockAfter: p.stockQty,
    orderId: null,
    note: text(input.note),
    createdBy: me.id,
    createdAt: now(),
  });
  return { ...done, stockQty: p.stockQty };
}

export function stopCounting(id: string) {
  Object.assign(product(id), {
    stockQty: null,
    stockSince: null,
    lowStockQty: null,
  });
  return done;
}

export function setLowStock(id: string, lowStockQty?: number) {
  const p = product(id);
  if (!p.stockSince) throw new DemoError("Count this product first.", 409);
  p.lowStockQty = lowStockQty ?? null;
  return done;
}

// ── Products ────────────────────────────────────────────────────────────────

const productValues = (data: ProductInput) => ({
  name: data.name.trim(),
  sku: text(data.sku),
  unit: text(data.unit),
  priceBdt: data.priceBdt ?? null,
  category: text(data.category),
  options: data.options ?? [],
  wholesalePriceBdt: data.wholesalePriceBdt ?? null,
  wholesaleMinQty: data.wholesaleMinQty ?? null,
  ...(data.imageDataUrl !== undefined && { imageUrl: data.imageDataUrl }),
});

export function createProduct(data: ProductInput) {
  const id = newId();
  sales.products.push({
    id,
    imageUrl: null,
    ...productValues(data),
    isAvailable: true,
    isActive: true,
    stockQty: null,
    stockSince: null,
    lowStockQty: null,
    createdAt: now(),
  });
  return { ...done, productId: id };
}

export function updateProduct(id: string, data: ProductInput) {
  Object.assign(product(id), productValues(data));
  return done;
}

export function changeProduct(
  id: string,
  change: { isActive?: boolean; isAvailable?: boolean },
) {
  Object.assign(product(id), change);
  return done;
}

export function deleteProducts(ids: string[]) {
  const used = ids
    .map(product)
    .filter((p) =>
      sales.orders.some((o) => o.items.some((line) => line.productId === p.id)),
    );
  if (used.length > 0) {
    const names = used.slice(0, 3).map((p) => p.name);
    const more = used.length > 3 ? ` and ${used.length - 3} more` : "";
    throw new DemoError(
      `Cannot delete ${names.join(", ")}${more}: past orders use ${used.length === 1 ? "it" : "them"}. Archive instead.`,
      409,
      { canArchive: true },
    );
  }
  sales.products = sales.products.filter((p) => !ids.includes(p.id));
  return { ...done, count: ids.length };
}

// ── Businesses ──────────────────────────────────────────────────────────────

function businessValues(data: BusinessInput) {
  const address = text(data.address);
  const area = text(data.area);
  const latitude = data.customLatitude ?? data.latitude;
  const longitude = data.customLongitude ?? data.longitude;
  const found = locate([address, area].filter(Boolean).join(", "));
  const pin =
    latitude != null && longitude != null ? { latitude, longitude } : found;
  return {
    name: data.name.trim(),
    category: text(data.category),
    ...(data.customerType && { customerType: data.customerType }),
    area: area ?? found?.area ?? null,
    district: text(data.district) ?? found?.district ?? null,
    contactName: text(data.contactName),
    phoneRaw: text(data.phoneRaw),
    address,
    // Only a known pin, so an edit never erases the one there is.
    ...(pin && {
      latitude: pin.latitude,
      longitude: pin.longitude,
      coordinateSource: "dual_verified",
    }),
  };
}

function addBusiness(
  values: Partial<Business> & Pick<Business, "name">,
): Business {
  const added: Business = {
    id: newId(),
    contactId: null,
    category: null,
    area: null,
    district: null,
    contactName: null,
    phoneRaw: null,
    address: null,
    latitude: null,
    longitude: null,
    coordinateSource: null,
    customerType: "business",
    isActive: true,
    createdAt: now(),
    ...values,
  };
  sales.businesses.push(added);
  return added;
}

export function createBusiness(data: BusinessInput) {
  const values = businessValues(data);
  const phone = lastTen(values.phoneRaw);
  const existing = sales.businesses.find(
    (b) =>
      b.name.toLowerCase() === values.name.toLowerCase() ||
      (phone !== null && lastTen(b.phoneRaw) === phone),
  );
  if (existing?.isActive) {
    throw new DemoError(
      `‘${existing.name}’ already exists in the active client directory.`,
      409,
      { isExisting: true, businessId: existing.id },
    );
  }
  if (existing) {
    existing.isActive = true;
    return {
      ...done,
      businessId: existing.id,
      restored: true,
      message: `‘${existing.name}’ was previously archived. It has been restored with its order history.`,
    };
  }
  return { ...done, businessId: addBusiness(values).id };
}

export function updateBusiness(id: string, data: BusinessInput) {
  Object.assign(business(id), businessValues(data));
  return done;
}

export function setBusinessActive(id: string, isActive: boolean) {
  business(id).isActive = isActive;
  return done;
}

function refuseIfPaid(orders: Order[], instead: string) {
  const paid = orders.find((o) =>
    sales.payments.some((p) => p.orderId === o.id && !p.voidedAt),
  );
  if (paid) {
    throw new DemoError(
      `Order ${paid.externalOrderId ?? ""} has payments on it, so it cannot be deleted. ${instead} instead.`,
      409,
    );
  }
}

function removeOrders(orders: Order[]) {
  settleStock(orders, { deleting: true });
  const ids = new Set(orders.map((o) => o.id));
  sales.orders = sales.orders.filter((o) => !ids.has(o.id));
  sales.payments = sales.payments.filter((p) => !ids.has(p.orderId));
  for (const m of sales.movements) {
    if (m.orderId && ids.has(m.orderId)) m.orderId = null;
  }
}

export function deleteBusinesses(ids: string[]) {
  ids.map(business);
  const orders = sales.orders.filter((o) => ids.includes(o.businessId));
  refuseIfPaid(orders, "Archive the customer");
  removeOrders(orders);
  sales.businesses = sales.businesses.filter((b) => !ids.includes(b.id));
  return { ...done, count: ids.length };
}

// ── Orders ──────────────────────────────────────────────────────────────────

const toLines = (items: OrderItemInput[]) =>
  items.map(
    (item): OrderLine => ({
      id: newId(),
      productId: item.productId || null,
      name: text(item.sourceProductName),
      quantity: item.quantity,
      unitPriceBdt: item.unitPriceBdt,
      choices: item.choices ?? [],
      note: text(item.note),
    }),
  );
const lineTotal = (items: OrderItemInput[]) =>
  money(sum(items, (item) => item.quantity * item.unitPriceBdt));

function findCustomer(input: ChatOrderInput) {
  if (input.contactId) return businessOfContact(contact(input.contactId));
  if (input.businessId) {
    const known = business(input.businessId);
    if (!known.isActive) {
      throw new DemoError(
        `"${known.name}" is archived. Restore it before you take an order.`,
        409,
      );
    }
    return known;
  }
  return null;
}

export function createChatOrder(
  input: ChatOrderInput,
): ChatOrderResult & { success: true } {
  const c = input.contactId ? contact(input.contactId) : null;
  const items = input.items.filter((item) => item.quantity > 0);
  if (items.length === 0) throw new DemoError("Add at least one item.");
  if (items.some((i) => !i.productId && !text(i.sourceProductName))) {
    throw new DemoError("Every item needs a name.");
  }
  const isDelivery = input.fulfilment === "delivery";
  const isDineIn = input.fulfilment === "dine_in";
  const tableName = isDineIn ? text(input.tableName) : null;
  if (isDineIn && !tableName) throw new DemoError("Enter the table.");
  const address = isDelivery ? text(input.address) : null;
  const phone = text(input.customer.phone);
  if (isDelivery && !address) {
    throw new DemoError("A delivery needs an address.");
  }
  if (isDelivery && !phone) {
    throw new DemoError("A delivery needs a phone number.");
  }
  const fee = isDelivery ? (input.deliveryFeeBdt ?? 0) : 0;
  const total = lineTotal([...items, { quantity: 1, unitPriceBdt: fee }]);
  if ((input.payment?.amountBdt ?? 0) > total) {
    throw new DemoError("The payment is more than the order's total.");
  }

  const found = locate(address);
  const place = {
    address,
    area: input.pin?.area ?? found?.area ?? null,
    district: found?.district ?? null,
    latitude: input.pin?.latitude ?? found?.latitude ?? null,
    longitude: input.pin?.longitude ?? found?.longitude ?? null,
    coordinateSource: input.pin || found ? "dual_verified" : null,
  };
  const known =
    findCustomer(input) ??
    sales.businesses.find(
      (b) => phone !== null && lastTen(b.phoneRaw) === lastTen(phone),
    );
  const customer =
    known ??
    addBusiness({
      ...place,
      name: text(input.customer.name) || c?.name || phone || "Customer",
      customerType: input.customer.type,
      contactId: c?.id ?? null,
      contactName: c?.name ?? null,
      phoneRaw: phone,
    });
  if (known) {
    known.isActive = true;
    if (c) known.contactId ??= c.id;
    known.phoneRaw ??= phone;
    if (address && (!known.address || input.saveAddress)) {
      Object.assign(known, place);
    } else if (address === known.address && input.pin) {
      known.latitude = input.pin.latitude;
      known.longitude = input.pin.longitude;
    }
  }

  const added: Order = {
    ...ORDER,
    id: input.id,
    businessId: customer.id,
    contactId: c?.id ?? null,
    orderedAt: input.orderedAt
      ? new Date(input.orderedAt).toISOString()
      : now(),
    createdAt: now(),
    status: "PENDING",
    stageId: sales.stages.find((s) => s.status === "PENDING")?.id ?? null,
    source: c ? "chat" : "manual",
    externalOrderId: `ORD-${Date.now().toString(36).toUpperCase()}`,
    fulfilment: input.fulfilment,
    tableName,
    deliveryPhone: phone,
    deliveryAddress: address,
    deliveryFeeBdt: fee,
    note: text(input.note),
    neededAt: input.neededAt ?? null,
    totalAmountBdt: total,
    tracksPayment: true,
    items: toLines(items),
  };
  sales.orders.push(added);
  settleStock([added], input);
  if (input.draft) {
    const draft = sales.drafts.find((d) => d.id === input.draft?.id);
    if (draft?.status !== "open") {
      throw new DemoError("This AI order was already decided on.", 409);
    }
    Object.assign(draft, {
      status: "approved",
      orderId: added.id,
      decidedAt: now(),
    });
  }
  if (input.payment && input.payment.amountBdt > 0) {
    refuseUsedReference(input.payment);
    addPayment(added.id, "payment", { id: newId(), ...input.payment });
  }
  return {
    success: true,
    orderId: added.id,
    orderNumber: added.externalOrderId ?? "",
    businessId: customer.id,
    customerName: customer.name,
    customerCreated: !known,
    onMap: customer.latitude !== null,
    totalBdt: total,
  };
}

export function updateOrder(data: UpdateOrderInput) {
  const o = order(data.id);
  const items = (data.items ?? []).filter((item) => item.quantity > 0);
  const isDirect = data.isDirectTotal ?? items.length === 0;
  o.orderedAt = data.orderedAt ? new Date(data.orderedAt).toISOString() : null;
  o.status = data.status ?? o.status;
  o.externalOrderId = text(data.externalOrderId) ?? o.externalOrderId;
  o.totalAmountBdt = isDirect
    ? (data.totalAmountBdt ?? o.totalAmountBdt)
    : lineTotal([...items, { quantity: 1, unitPriceBdt: o.deliveryFeeBdt }]);
  if (data.neededAt !== undefined) o.neededAt = data.neededAt;
  o.items = isDirect ? [] : toLines(items);
  settleStock([o], data);
  return done;
}

export function cancelOrder(id: string) {
  const o = order(id);
  o.status = "CANCELLED";
  settleStock([o]);
  return done;
}

export function deleteOrders(ids: string[]) {
  const orders = ids.map(order);
  refuseIfPaid(orders, "Cancel it");
  removeOrders(orders);
  return { ...done, count: ids.length };
}

export function setOrderStage(orderId: string, stageId: string) {
  const o = order(orderId);
  const stage = sales.stages.find((s) => s.id === stageId);
  if (!stage) {
    throw new DemoError("That step no longer exists. Reload the page.", 404);
  }
  o.stageId = stageId;
  o.status = stage.status;
  settleStock([o], { allowShort: true });
  return { ...done, stageName: stage.name };
}

export function rejectOrderDraft(id: string, reason?: string) {
  const draft = sales.drafts.find((d) => d.id === id);
  if (draft?.status !== "open") {
    throw new DemoError("Someone already decided on this order.", 409);
  }
  Object.assign(draft, {
    status: "rejected",
    reason: text(reason),
    decidedAt: now(),
  });
  return done;
}

// ── Payments ────────────────────────────────────────────────────────────────

type Received = Pick<PaymentInput, "id" | "amountBdt" | "method"> &
  Partial<Pick<PaymentInput, "reference" | "note">>;
const cleanReference = (reference?: string) =>
  text(reference)?.toUpperCase() ?? null;

function refuseUsedReference(input: Pick<Received, "method" | "reference">) {
  const reference = cleanReference(input.reference);
  if (!reference || input.method === "cash") return;
  const used = sales.payments.find(
    (p) =>
      p.method === input.method &&
      p.reference === reference &&
      p.kind === "payment" &&
      !p.voidedAt,
  );
  if (used) {
    throw new DemoError(
      `Transaction ${reference} is already recorded on order ${order(used.orderId).externalOrderId ?? ""}.`,
      409,
    );
  }
}

function addPayment(
  orderId: string,
  kind: "payment" | "refund",
  input: Received,
  riderId: string | null = null,
) {
  sales.payments.push({
    id: newId(),
    batchId: input.id,
    orderId,
    kind,
    amountBdt: input.amountBdt,
    method: input.method,
    reference: cleanReference(input.reference),
    note: text(input.note),
    createdBy: me.id,
    createdAt: now(),
    voidedAt: null,
    riderId,
    handedOverAt: null,
  });
}

const wasRecorded = (id: string) =>
  sales.payments.some((p) => p.batchId === id);

export function recordPayment(input: PaymentInput) {
  const o = order(input.orderId);
  if (wasRecorded(input.id)) return done;
  const { paidBdt, dueBdt } = balanceOf(o, true);
  if (input.kind === "refund") {
    if (input.amountBdt > paidBdt) {
      throw new DemoError(`Only ${taka(paidBdt)} was paid on this order.`);
    }
  } else {
    refuseMoreThan(dueBdt, input.amountBdt);
    refuseUsedReference(input);
  }
  addPayment(o.id, input.kind, input);
  o.tracksPayment = true;
  return done;
}

function refuseMoreThan(dueBdt: number, amountBdt: number) {
  if (amountBdt > dueBdt) {
    throw new DemoError(
      dueBdt === 0
        ? "Nothing is due on this order."
        : `Only ${taka(dueBdt)} is due on this order.`,
    );
  }
}

/** One payment for several orders of a customer; the oldest is paid first. */
export function receiveCustomerPayment(businessId: string, input: Received) {
  if (wasRecorded(input.id)) return { ...done, orderCount: 0 };
  const at = (o: Order) => o.orderedAt ?? o.createdAt;
  const open = sales.orders
    .filter((o) => o.businessId === businessId)
    .sort((a, b) => at(a).localeCompare(at(b)))
    .map((o) => ({ id: o.id, due: balanceOf(o).dueBdt }))
    .filter((o) => o.due > 0);
  const due = money(sum(open, (o) => o.due));
  if (input.amountBdt > due) {
    throw new DemoError(
      due === 0
        ? "This customer has nothing due."
        : `This customer owes ${taka(due)} in all.`,
    );
  }
  refuseUsedReference(input);
  let left = input.amountBdt;
  let orderCount = 0;
  for (const o of open) {
    if (left <= 0) break;
    const amountBdt = Math.min(left, o.due);
    addPayment(o.id, "payment", { ...input, amountBdt });
    left = money(left - amountBdt);
    orderCount++;
  }
  return { ...done, orderCount };
}

export function voidPayment(id: string) {
  const payment = sales.payments.find((p) => p.id === id);
  if (!payment) throw new DemoError("Payment not found.", 404);
  const { paidBdt } = balanceOf(order(payment.orderId), true);
  if (
    payment.kind === "payment" &&
    payment.amountBdt > paidBdt &&
    !payment.voidedAt
  ) {
    throw new DemoError(
      "Part of this payment was refunded. Undo the refund first.",
      409,
    );
  }
  payment.voidedAt ??= now();
  return done;
}

export function issueInvoice(orderId: string) {
  const o = order(orderId);
  if (o.invoiceNumber === null) {
    if (o.status === "CANCELLED" || o.status === "RETURNED") {
      throw new DemoError("This order was cancelled or returned.", 409);
    }
    if (!o.totalAmountBdt) {
      throw new DemoError("Give the order a total before its invoice.");
    }
    o.invoiceNumber = ++sales.lastInvoice;
    o.invoicedAt = now();
  }
  return { ...done, invoiceNumber: o.invoiceNumber };
}

// ── Deliveries ──────────────────────────────────────────────────────────────

export function saveRider(input: {
  id?: string;
  name: string;
  phone?: string;
}) {
  const values = { name: input.name.trim(), phone: text(input.phone) };
  if (input.id) {
    Object.assign(rider(input.id), values);
    return { ...done, riderId: input.id };
  }
  const id = newId();
  sales.riders.push({ id, ...values, isActive: true, hasLink: false });
  return { ...done, riderId: id };
}

export function setRiderActive(id: string, isActive: boolean) {
  const r = rider(id);
  if (!isActive) {
    const open = readStops(id).length;
    if (open > 0) {
      throw new DemoError(
        `${r.name} still has ${open} open ${open === 1 ? "delivery" : "deliveries"}. Give them to someone else first.`,
        409,
      );
    }
    const cash = cashOf(id);
    if (cash > 0) {
      throw new DemoError(
        `${r.name} still holds ${taka(cash)}. Record that you received it first.`,
        409,
      );
    }
    r.hasLink = false;
  }
  r.isActive = isActive;
  return done;
}

export function createRiderLink(id: string) {
  rider(id).hasLink = true;
  return { ...done, secret: id };
}

export function receiveRiderCash(id: string, amountBdt: number) {
  const cash = cashOf(id);
  if (cash > 0 && cash !== money(amountBdt)) {
    throw new DemoError(
      `${rider(id).name} now holds ${taka(cash)}. Count it again.`,
      409,
    );
  }
  for (const p of sales.payments) {
    if (p.riderId === id && !p.voidedAt) p.handedOverAt ??= now();
  }
  return { ...done, amountBdt: cash };
}

export function assignRider(orderId: string, riderId?: string) {
  const o = order(orderId);
  if (o.status !== "PENDING") {
    throw new DemoError("This order is no longer open.", 409);
  }
  if (riderId) {
    if (o.fulfilment && o.fulfilment !== "delivery") {
      throw new DemoError("The customer does not want this one delivered.");
    }
    if (o.consignmentId) {
      throw new DemoError("A courier already has this order.", 409);
    }
    const r = rider(riderId);
    if (!r.isActive) {
      throw new DemoError(`${r.name} no longer delivers for you.`, 409);
    }
  }
  o.riderId = riderId ?? null;
  o.riderStatus = riderId ? "assigned" : null;
  o.riderNote = null;
  o.riderAt = riderId ? now() : null;
  return done;
}

export type DeliveryStep =
  | { step: "start" }
  | { step: "deliver"; cashBdt: number }
  | { step: "fail"; reason?: string };

export function updateDelivery(orderId: string, input: DeliveryStep) {
  const o = order(orderId);
  if (!o.riderId) throw new DemoError("Give the order to a rider first.", 409);
  const target = { start: "on_way", deliver: "delivered", fail: "failed" }[
    input.step
  ] as "on_way" | "delivered" | "failed";
  if (o.riderStatus === target) return done;
  if (o.status !== "PENDING") {
    throw new DemoError("The shop has closed this order.", 409);
  }
  if (input.step === "start") {
    const onWay = sales.stages.filter(
      (s) =>
        s.status === "PENDING" && s.deliveryOnly && !/courier/i.test(s.name),
    );
    o.stageId = onWay[onWay.length - 1]?.id ?? o.stageId;
  } else if (input.step === "deliver") {
    const cash = money(input.cashBdt);
    if (cash > 0) {
      refuseMoreThan(balanceOf(o, true).dueBdt, cash);
      addPayment(
        o.id,
        "payment",
        { id: newId(), amountBdt: cash, method: "cash" },
        o.riderId,
      );
      o.tracksPayment = true;
    }
    o.status = "COMPLETED";
    o.stageId =
      sales.stages.find((s) => s.status === "COMPLETED")?.id ?? o.stageId;
  }
  o.riderStatus = target;
  o.riderNote = input.step === "fail" ? text(input.reason) : null;
  o.riderAt = now();
  return done;
}

// ── Courier ─────────────────────────────────────────────────────────────────

/** Looks like the real thing, but no parcel is sent anywhere. */
export function bookCourier(orderId: string, input: CourierBookingInput = {}) {
  const o = order(orderId);
  const b = business(o.businessId);
  if (o.consignmentId) {
    throw new DemoError("A courier already has this order.", 409);
  }
  if (o.status !== "PENDING") {
    throw new DemoError("This order is no longer open.", 409);
  }
  if (o.fulfilment && o.fulfilment !== "delivery") {
    throw new DemoError("The customer does not want this one delivered.");
  }
  if (o.riderStatus === "assigned" || o.riderStatus === "on_way") {
    throw new DemoError(
      "A rider has this order. Take it back from the rider first.",
      409,
    );
  }
  if (!lastTen(text(input.phone) ?? o.deliveryPhone ?? b.phoneRaw)) {
    throw new DemoError(
      "Enter the customer's phone number. The courier needs it.",
    );
  }
  if (!(text(input.address) ?? o.deliveryAddress ?? b.address)) {
    throw new DemoError("Enter the address the courier should go to.");
  }
  const { dueBdt } = balanceOf(o);
  const collectBdt = input.collectBdt ?? dueBdt;
  if (o.tracksPayment && collectBdt > dueBdt) {
    throw new DemoError(
      dueBdt === 0
        ? "Nothing is due on this order, so the courier must collect 0."
        : `Only ${taka(dueBdt)} is due on this order.`,
    );
  }
  const number = 9_500_000 + sales.orders.indexOf(o);
  const at = sales.stages.findIndex((s) => s.id === stageOf(o)?.id);
  const next = sales.stages.findIndex(
    (s) => s.status === "PENDING" && s.deliveryOnly && /courier/i.test(s.name),
  );
  Object.assign(o, {
    consignmentId: String(number),
    trackingCode: `DEMO${number}`,
    codAmount: collectBdt,
    sourceStatusRaw: "in_review",
    deliveryPhone: text(input.phone) ?? o.deliveryPhone,
    deliveryAddress: text(input.address) ?? o.deliveryAddress,
    riderId: null,
    riderStatus: null,
    riderNote: null,
    riderAt: null,
    ...(next > at && { stageId: sales.stages[next].id }),
  });
  return { ...done, collectBdt, trackingCode: o.trackingCode };
}

export function releaseCourier(orderId: string) {
  const o = order(orderId);
  if (o.status === "COMPLETED" || o.status === "PARTIAL") {
    throw new DemoError("The courier has already delivered this.", 409);
  }
  Object.assign(o, {
    consignmentId: null,
    trackingCode: null,
    codAmount: null,
    sourceStatusRaw: null,
  });
  return done;
}

// ── Settings ────────────────────────────────────────────────────────────────

export function saveOrderStages(input: OrderStageInput[]) {
  const names = input.map((stage) => stage.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) {
    throw new DemoError("Two steps have the same name.");
  }
  for (const [status, label] of [
    ["PENDING", "open"],
    ["COMPLETED", "delivered"],
    ["CANCELLED", "cancelled"],
  ]) {
    if (!input.some((stage) => stage.status === status)) {
      throw new DemoError(`Keep at least one ${label} step.`);
    }
  }
  sales.stages = input.map((stage) => ({
    id: stage.id ?? newId(),
    name: stage.name.trim(),
    status: stage.status,
    deliveryOnly: stage.status === "PENDING" && (stage.deliveryOnly ?? false),
  }));
  return done;
}

export function saveSalesSettings(
  input: Partial<Omit<SalesSettings, "invoice" | "businessType">> & {
    businessType?: NonNullable<SalesSettings["businessType"]>;
    useSuggestedSteps?: boolean;
    invoice?: { [K in keyof SalesSettings["invoice"]]?: string };
  },
) {
  const { settings } = sales;
  if (input.businessType) settings.businessType = input.businessType;
  if (input.deliveryFees) settings.deliveryFees = input.deliveryFees;
  if (input.aiOrders !== undefined) settings.aiOrders = input.aiOrders;
  if (input.aiPictures !== undefined) settings.aiPictures = input.aiPictures;
  if (input.invoice) {
    settings.invoice = {
      name: text(input.invoice.name),
      address: text(input.invoice.address),
      phone: text(input.invoice.phone),
      note: text(input.invoice.note),
    };
  }
  if (input.businessType && input.useSuggestedSteps) {
    const { steps } = BUSINESS_TYPES[input.businessType];
    saveOrderStages(
      steps.map((step) => ({
        ...step,
        id: sales.stages.find(
          (s) =>
            s.status === step.status &&
            s.name.toLowerCase() === step.name.toLowerCase(),
        )?.id,
      })),
    );
  }
  return done;
}

// ── Chat link ───────────────────────────────────────────────────────────────

export function unlinkContact(contactId: string) {
  for (const b of sales.businesses) {
    if (b.contactId === contactId) b.contactId = null;
  }
  return done;
}

export function linkBusinessToContact(businessId: string, contactId: string) {
  const b = business(businessId);
  unlinkContact(contact(contactId).id);
  b.contactId = contactId;
  return done;
}

export function createBusinessFromContact(contactId: string, name?: string) {
  const c = contact(contactId);
  const result = createBusiness({
    name: text(name) || c.name,
    contactName: c.name,
    phoneRaw: c.phone ?? undefined,
  });
  linkBusinessToContact(result.businessId, contactId);
  return result;
}
