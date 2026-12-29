import {
  getDistrictCoordinates,
  type ItemChoice,
  itemName,
  type ProductOption,
  productUnitPrice,
} from "@converra/shared";
import type { Needed, RawData, RawOrder } from "./store";

export interface SampleProduct {
  name: string;
  sku?: string;
  unit?: string;
  category: string;
  priceBdt: number;
  options: ProductOption[];
  /** Left out for what nobody counts. */
  counted?: number;
  lowStockQty?: number;
  isAvailable?: boolean;
}

/** A business of the demo that sells to people. */
export interface Sample {
  name: string;
  type: "shop" | "restaurant";
  /** In the order of the recorded products, which the orders point at. */
  products: SampleProduct[];
  /** Its own names for the recorded steps. */
  stages: Record<string, string>;
  /** One rider for the parcels nearby, and the courier for the rest. */
  usesCourier: boolean;
  usernames: { instagram: string; telegram: string };
  botName: string;
  /** In place of the "Wholesale" tag. */
  tag: string;
  /** In place of the recorded ones, by their shortcut. */
  quickReplies: Record<
    string,
    { shortcut: string; title: string; content: string }
  >;
  deliveryFees?: { name: string; priceBdt: number }[];
  contactNames: Record<string, string>;
  /** About the customer whose chat opens first. */
  customerNote: string;
  /** Chats that are over, a question and its answer. */
  answered: [string, string][];
  /** Lines of the open chats, by what the distributor's customers wrote. */
  lines: Record<string, string>;
  /** What the AI wrote down in the first chat. */
  draft: {
    product: number;
    quantity: number;
    choices: string[];
    note?: string;
  }[];
  draftNeeded?: Needed;
  /** Open orders for a set time, by order. */
  needed: Record<string, Needed & { itemNote?: string }>;
  /** Open orders the customer collects. */
  pickups?: string[];
}

export const one = (name: string, ...choices: (string | [string, number])[]) =>
  ({
    name,
    pick: "one",
    choices: choices.map((choice) =>
      typeof choice === "string"
        ? { name: choice, priceBdt: 0 }
        : { name: choice[0], priceBdt: choice[1] },
    ),
  }) satisfies ProductOption;

const FIRST =
  "Nusrat Sadia Tasnim Farzana Mim Anika Rumana Sharmin Lamia Jannat Rakib Shakil Tanjim Arif Mahin Fahim Sabbir Nayeem Rasel Tamanna".split(
    " ",
  );
const LAST =
  "Akter Rahman Islam Hasan Chowdhury Khatun Ahmed Sultana Hossain Begum Haque".split(
    " ",
  );
const DISTRICTS = "Chattogram Sylhet Khulna Rajshahi Cumilla Gazipur".split(
  " ",
);

/** The same text always gives the same number. */
function pick(text: string, count: number) {
  let hash = 7;
  for (const letter of text) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return (hash >>> 3) % count;
}
const person = (id: string) =>
  `${FIRST[pick(id, FIRST.length)]} ${LAST[pick(`${id}.`, LAST.length)]}`;

const choose = (options: ProductOption[], key: string): ItemChoice[] =>
  options
    // Not everybody wants an extra.
    .filter((option) => option.pick === "one" || pick(key, 3) === 0)
    .map(({ name, choices }) => ({
      option: name,
      name: choices[pick(key + name, choices.length)].name,
    }));

const priceOf = (product: SampleProduct, choices: ItemChoice[]) =>
  productUnitPrice(
    { ...product, wholesalePriceBdt: null, wholesaleMinQty: null },
    choices,
    1,
  ) ?? 0;

/** People buy one or two where shops took boxes. */
const fewer = (quantity: number) => (quantity >= 10 ? 2 : 1);

/**
 * The recorded data is a distributor's. This keeps its dates, people and
 * history, and changes what is sold and to whom.
 */
export function toSample(raw: RawData, sample: Sample): RawData {
  const { sales } = raw;
  const { products: PRODUCTS, usesCourier } = sample;
  const pickups = new Set(sample.pickups);
  const paid = new Map<string, { before: number; after: number }>();
  const totals = new Map<string, { before: number; after: number }>();

  const changeOrder = (recorded: RawOrder): RawOrder => {
    let order = recorded;
    if (!usesCourier) {
      const {
        consignmentId: _consignmentId,
        trackingCode: _trackingCode,
        sourceStatusRaw: _sourceStatusRaw,
        codAmount: _codAmount,
        ...rest
      } = recorded;
      order = { ...rest, source: "chat" };
    }
    if (pickups.has(order.id)) {
      const { deliveryAddress: _deliveryAddress, ...rest } = order;
      order = { ...rest, fulfilment: "pickup", deliveryFeeBdt: 0 };
    }
    const items = order.items.map(
      ([product, quantity], i): RawOrder["items"][0] => {
        const choices = choose(PRODUCTS[product].options, `${order.id}${i}`);
        return [
          product,
          fewer(quantity),
          priceOf(PRODUCTS[product], choices),
          choices,
        ];
      },
    );
    const after = items.reduce(
      (total, [, quantity, price]) => total + quantity * price,
      order.deliveryFeeBdt ?? 0,
    );
    totals.set(order.id, { before: order.totalAmountBdt ?? 0, after });
    return {
      ...order,
      items,
      totalAmountBdt: after,
      ...(order.codAmount && { codAmount: after }),
    };
  };
  const orders = sales.orders.map(changeOrder);

  // A kitchen has its orders open for minutes, not hours.
  const recordedAt = Date.parse(raw.recordedAt);
  const isOpen = new Set(
    sales.orders.filter((o) => o.status === "PENDING").map((o) => o.id),
  );
  const TIMES = ["createdAt", "orderedAt", "riderAt"];
  const sooner = <T extends object>(row: T, orderId: unknown): T =>
    usesCourier || !isOpen.has(String(orderId))
      ? row
      : (Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key,
            TIMES.includes(key) && typeof value === "string"
              ? new Date(
                  recordedAt - (recordedAt - Date.parse(value)) / 2.5,
                ).toISOString()
              : value,
          ]),
        ) as T);

  /** The same part of the bill is paid as before, and all of it when it was. */
  const payments = sales.payments.map((payment) => {
    const changed =
      !usesCourier && payment.method === "courier"
        ? { ...payment, method: "cash" }
        : payment;
    const total = totals.get(payment.orderId);
    if (!total?.before) return changed;
    const sofar = paid.get(payment.orderId) ?? { before: 0, after: 0 };
    const before = sofar.before + payment.amountBdt;
    const after =
      before >= total.before
        ? total.after
        : Math.round((before / total.before) * (total.after / 10)) * 10;
    paid.set(payment.orderId, { before, after });
    return sooner(
      { ...changed, amountBdt: after - sofar.after },
      payment.orderId,
    );
  });

  const [rider] = sales.riders;
  const withCourier = sales.stages.find((s) => s.name === "With courier");
  const onTheWay = sales.stages.find((s) => s.name === "On the way");
  let parcel = 0;
  const sent = orders.map((order) => {
    if (!usesCourier) return sooner(order, order.id);
    const { riderId, riderStatus, riderAt, ...rest } = order;
    const isCouriers = riderId !== rider.id || order.stageId === onTheWay?.id;
    if (!riderId || !isCouriers) return order;
    parcel++;
    return {
      ...rest,
      stageId: withCourier?.id,
      consignmentId: `900040${parcel}`,
      trackingCode: `DEMO1040${parcel}`,
      sourceStatusRaw: "in_review",
      codAmount: (order.totalAmountBdt ?? 0) - (paid.get(order.id)?.after ?? 0),
    };
  });

  const stock = PRODUCTS.map((product) => product.counted ?? 0);
  const movements = sales.movements.flatMap((movement) => {
    const at = sales.products.findIndex((p) => p.id === movement.productId);
    const { counted } = PRODUCTS[at];
    if (counted === undefined) return [];
    const quantity =
      movement.kind === "count" ? counted : -fewer(Math.abs(movement.quantity));
    stock[at] = movement.kind === "count" ? quantity : stock[at] + quantity;
    return [
      sooner(
        { ...movement, quantity, stockAfter: stock[at] },
        movement.orderId,
      ),
    ];
  });

  const nameOf = new Map(
    raw.contacts.map((c) => [
      c.id,
      c.status === "resolved"
        ? person(c.id)
        : (sample.contactNames[c.name] ?? c.name),
    ]),
  );
  const isOver = new Set(
    raw.contacts.filter((c) => c.status === "resolved").map((c) => c.id),
  );

  return {
    ...raw,
    needed: sample.needed,
    draftNeeded: sample.draftNeeded,
    customerNote: sample.customerNote,
    company: { ...raw.company, name: sample.name },
    accounts: raw.accounts.map((account) => ({
      ...account,
      displayName:
        {
          messenger: sample.name,
          instagram: sample.usernames.instagram,
        }[account.channel] ?? sample.botName,
      username: account.username && sample.usernames.telegram,
    })),
    tags: raw.tags.map((tag) =>
      tag.name === "Wholesale" ? { ...tag, name: sample.tag } : tag,
    ),
    quickReplies: raw.quickReplies.map((reply) => ({
      ...reply,
      ...sample.quickReplies[reply.shortcut],
    })),
    contacts: raw.contacts.map((c) => ({ ...c, name: nameOf.get(c.id) ?? "" })),
    messages: raw.messages.map((message) => {
      const { contactId, content, fromMe } = message;
      if (!isOver.has(contactId)) {
        return { ...message, content: sample.lines[content] ?? content };
      }
      if (content === "Thank you") return message;
      const pair = sample.answered[pick(contactId, sample.answered.length)];
      return { ...message, content: pair[fromMe ? 1 : 0] };
    }),
    sales: {
      ...sales,
      products: sales.products.map((product, i) => {
        const { counted, ...sold } = PRODUCTS[i];
        return {
          ...product,
          lowStockQty: null,
          unit: "piece",
          sku: null,
          ...sold,
          wholesalePriceBdt: null,
          wholesaleMinQty: null,
          ...(counted === undefined
            ? { stockQty: null, stockSince: null }
            : { stockQty: stock[i] }),
        };
      }),
      businesses: sales.businesses.map((customer) => {
        const { id, contactId } = customer;
        const name = (contactId && nameOf.get(contactId)) || person(id);
        const shared = {
          ...customer,
          name,
          category: null,
          contactName: null,
          customerType: "person",
        };
        // Four in ten live outside Dhaka.
        if (!usesCourier || contactId || pick(id, 10) >= 4) return shared;
        const district = DISTRICTS[pick(`${id}-`, DISTRICTS.length)];
        const at = getDistrictCoordinates(district);
        const spread = (key: string) => (pick(id + key, 200) - 100) / 4000;
        return {
          ...shared,
          area: null,
          district,
          address: `House ${1 + pick(id, 60)}, Road ${1 + pick(`${id}r`, 14)}, ${district}`,
          latitude: at ? at.lat + spread("lat") : null,
          longitude: at ? at.lng + spread("lng") : null,
        };
      }),
      orders: sent,
      payments,
      riders: usesCourier ? [rider] : sales.riders,
      stages: sales.stages
        .filter((stage) => stage !== (usesCourier ? onTheWay : withCourier))
        .map((stage) => ({
          ...stage,
          name: sample.stages[stage.name] ?? stage.name,
        })),
      movements,
      drafts: sales.drafts.map((draft) => ({
        ...draft,
        customerName: nameOf.get(draft.contactId) ?? null,
        items: sample.draft.map(({ product: at, quantity, choices, note }) => {
          const product = PRODUCTS[at];
          const chosen = choices.map((name, i) => ({
            option: product.options[i].name,
            name,
          }));
          return {
            productId: sales.products[at].id,
            sourceProductName: itemName(product.name, chosen),
            quantity,
            unitPriceBdt: priceOf(product, chosen),
            choices: chosen,
            ...(note && { note }),
          };
        }),
      })),
      settings: {
        ...sales.settings,
        businessType: sample.type,
        ...(sample.deliveryFees && { deliveryFees: sample.deliveryFees }),
        invoice: { ...sales.settings.invoice, name: sample.name },
      },
    },
  };
}
