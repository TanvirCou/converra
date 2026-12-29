import {
  type CompanyMemberRole,
  type CustomerType,
  type DraftGap,
  type DraftItem,
  type Fulfilment,
  type ItemChoice,
  itemName,
  type MemberPermissions,
  type OrderStage,
  type PaymentMethod,
  type ProductOption,
  type RiderStatus,
  resolvePermissions,
  type SalesOrderStatusValue,
  type SalesSettings,
  type StockMovement,
  shopDay,
  shopTime,
} from "@converra/shared";
import { type DemoShop, demoShop } from "../lib/demo";
import data from "./data.json";
import { ONLINE_FOOD } from "./online-food";
import { ONLINE_SHOP } from "./online-shop";
import { productPicture, SHOP_LOGOS } from "./pictures";
import { toSample } from "./sample-shop";

/** A refusal the screens show as it is, like the API's own. */
export class DemoError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const switchedOff = (what = "This") =>
  new DemoError(`${what} is switched off in the demo.`, 403);

interface DemoMember {
  userId: string;
  name: string;
  email: string;
  role: CompanyMemberRole;
  permissions?: Partial<MemberPermissions>;
  effectivePermissions: MemberPermissions;
}

export interface Business {
  id: string;
  contactId: string | null;
  name: string;
  category: string | null;
  area: string | null;
  district: string | null;
  contactName: string | null;
  phoneRaw: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinateSource: string | null;
  customerType: CustomerType;
  isActive: boolean;
  createdAt: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string | null;
  unit: string | null;
  priceBdt: number | null;
  category: string | null;
  options: ProductOption[];
  wholesalePriceBdt: number | null;
  wholesaleMinQty: number | null;
  isAvailable: boolean;
  isActive: boolean;
  stockQty: number | null;
  stockSince: string | null;
  lowStockQty: number | null;
  imageUrl: string | null;
  createdAt: string;
}

export interface OrderLine {
  id: string;
  productId: string | null;
  name: string | null;
  quantity: number;
  unitPriceBdt: number;
  choices: ItemChoice[];
  note: string | null;
}

export interface Order {
  id: string;
  businessId: string;
  contactId: string | null;
  orderedAt: string | null;
  createdAt: string;
  status: SalesOrderStatusValue;
  stageId: string | null;
  source: string;
  externalOrderId: string | null;
  totalAmountBdt: number | null;
  tracksPayment: boolean;
  fulfilment: Fulfilment | null;
  tableName: string | null;
  deliveryPhone: string | null;
  deliveryAddress: string | null;
  deliveryFeeBdt: number;
  note: string | null;
  neededAt: string | null;
  invoiceNumber: number | null;
  invoicedAt: string | null;
  riderId: string | null;
  riderStatus: RiderStatus | null;
  riderNote: string | null;
  riderAt: string | null;
  consignmentId: string | null;
  trackingCode: string | null;
  sourceStatusRaw: string | null;
  codAmount: number | null;
  items: OrderLine[];
}

export interface Payment {
  id: string;
  batchId: string;
  orderId: string;
  kind: "payment" | "refund";
  amountBdt: number;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  voidedAt: string | null;
  riderId: string | null;
  handedOverAt: string | null;
}

export interface Rider {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  hasLink: boolean;
}

export interface Movement {
  id: string;
  productId: string;
  kind: StockMovement["kind"];
  quantity: number;
  stockAfter: number;
  orderId: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface Draft {
  id: string;
  contactId: string;
  status: "open" | "approved" | "rejected" | "cancelled";
  revision: number;
  customerName: string | null;
  phone: string | null;
  fulfilment: Fulfilment | null;
  tableName: string | null;
  address: string | null;
  deliveryFeeBdt: number | null;
  items: DraftItem[];
  gaps: DraftGap[];
  note: string | null;
  neededAt: string | null;
  paymentClaim: string | null;
  orderId: string | null;
  reason: string | null;
  decidedAt: string | null;
  updatedAt: string;
}

export interface Sales {
  businesses: Business[];
  products: Product[];
  orders: Order[];
  payments: Payment[];
  riders: Rider[];
  stages: OrderStage[];
  movements: Movement[];
  drafts: Draft[];
  settings: SalesSettings;
  lastInvoice: number;
}

export interface Contact {
  id: string;
  name: string;
  customName: string | null;
  phone: string | null;
  accountId: string;
  channel: string;
  provider: string;
  conversationId: string;
  caseId: string | null;
  status: "open" | "pending" | "resolved";
  unread: number;
  assignedTo: string | null;
  assignedAt: string | null;
  tagIds: string[];
  isBlocked: boolean;
  isArchived: boolean;
  aiPaused: boolean;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  contactId: string;
  fromMe: boolean;
  userId: string | null;
  content: string;
  /** A picture sent from here, as a data URL. */
  imageUrl?: string;
  replyTo: string | null;
  isStarred: boolean;
  isDeleted: boolean;
  emoji: string | null;
  at: string;
}

export interface Note {
  id: string;
  contactId: string;
  isShared: boolean;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string | null;
  createdBy: string | null;
  createdAt: string;
}

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** The sample shop, moved in time so that its last chat is minutes old. */
function moveInTime<T>(value: T, by: number): T {
  if (typeof value === "string") {
    return ISO_TIME.test(value) && value > "2000"
      ? (new Date(Date.parse(value) + by).toISOString() as T)
      : value;
  }
  if (Array.isArray(value)) return value.map((v) => moveInTime(v, by)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, moveInTime(v, by)]),
    ) as T;
  }
  return value;
}

/** Fields left out of the file to keep it small. */
const BUSINESS = {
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
  isActive: true,
};
const PRODUCT = {
  sku: null,
  unit: null,
  priceBdt: null,
  category: null,
  wholesalePriceBdt: null,
  wholesaleMinQty: null,
  stockQty: null,
  stockSince: null,
  lowStockQty: null,
  imageUrl: null,
};
export const ORDER = {
  contactId: null,
  orderedAt: null,
  stageId: null,
  externalOrderId: null,
  totalAmountBdt: null,
  tracksPayment: false,
  fulfilment: null,
  tableName: null,
  deliveryPhone: null,
  deliveryAddress: null,
  deliveryFeeBdt: 0,
  note: null,
  neededAt: null,
  invoiceNumber: null,
  invoicedAt: null,
  riderId: null,
  riderStatus: null,
  riderNote: null,
  riderAt: null,
  consignmentId: null,
  trackingCode: null,
  sourceStatusRaw: null,
  codAmount: null,
};
const PAYMENT = {
  reference: null,
  note: null,
  createdBy: null,
  voidedAt: null,
  riderId: null,
  handedOverAt: null,
};
const DRAFT = {
  customerName: null,
  phone: null,
  fulfilment: null,
  tableName: null,
  address: null,
  deliveryFeeBdt: null,
  note: null,
  neededAt: null,
  paymentClaim: null,
  orderId: null,
  reason: null,
  decidedAt: null,
};
const CONTACT = {
  customName: null,
  phone: null,
  caseId: null,
  unread: 0,
  assignedTo: null,
  assignedAt: null,
  isBlocked: false,
  isArchived: false,
  aiPaused: false,
};

type Loose = Record<string, unknown>;
export type RawOrder = Loose & {
  id: string;
  /** Which product, how many, the price of one, and what was chosen. */
  items: [number, number, number, ItemChoice[]?][];
  riderId?: string;
  stageId?: string;
  codAmount?: number;
  totalAmountBdt?: number;
  deliveryFeeBdt?: number;
};

/** When something is needed: on a day from today, or in so many hours. */
export type Needed = { days: number; time: string } | { hours: number };

export interface RawData {
  needed?: Record<string, Needed & { itemNote?: string }>;
  draftNeeded?: Needed;
  customerNote?: string;
  recordedAt: string;
  companyId: string;
  sales: {
    businesses: (Loose & { id: string; contactId?: string })[];
    products: (Loose & { id: string; name: string })[];
    orders: RawOrder[];
    payments: (Loose & { orderId: string; amountBdt: number })[];
    riders: (Loose & { id: string })[];
    stages: OrderStage[];
    movements: (Loose & {
      productId: string;
      kind: string;
      quantity: number;
    })[];
    drafts: (Loose & { contactId: string })[];
    settings: Omit<SalesSettings, "aiPictures">;
  };
  contacts: (Loose & { id: string; name: string; status: string })[];
  messages: (Loose & {
    contactId: string;
    content: string;
    fromMe?: boolean;
  })[];
  tags: Tag[];
  company: Loose;
  user: { id: string; name: string; email: string };
  members: DemoMember[];
  connections: (Loose & { id: string; name: string; phoneNumber: string })[];
  accounts: (Loose & {
    id: string;
    displayName: string;
    username: string | null;
    channel: string;
  })[];
  capabilities: Record<string, unknown>;
  auditActions: unknown[];
  audit: (Loose & { action: string; createdAt: string })[];
  billing: { subscription: Loose; usage: Loose; plans: Loose[] } & Loose;
  slaPolicy: Loose & { id: string };
  quickReplies: {
    id: string;
    title: string;
    shortcut: string;
    content: string;
  }[];
  autoReply: Loose;
  site: Loose;
  notificationPreferences: Loose;
}

/** The distributor's open orders for a set day. */
const NEEDED: RawData["needed"] = {
  "0fbdb3f8-353d-4ed5-b42d-ae4f1cd17fcb": { days: 1, time: "11:00" },
  "4a642171-420c-4b6a-a937-7c77131f8838": { days: 2, time: "17:00" },
};

/** Always a little ahead of the visitor's own time. */
function neededAt(needed: Needed | undefined): string | null {
  if (!needed) return null;
  if ("days" in needed) {
    return `${shopDay(Date.now(), needed.days)}T${needed.time}`;
  }
  const half = 30 * 60_000;
  const at = Math.ceil((Date.now() + needed.hours * 2 * half) / half) * half;
  return shopTime(at);
}

const SAMPLES = { shop: ONLINE_SHOP, food: ONLINE_FOOD };

export function load(shop: DemoShop) {
  const recorded = data as unknown as RawData;
  const raw =
    shop === "distributor" ? recorded : toSample(recorded, SAMPLES[shop]);
  const { needed = NEEDED, draftNeeded, customerNote } = raw;
  const { sales, contacts, messages, ...rest } = moveInTime(
    raw,
    Date.now() - Date.parse(raw.recordedAt),
  );
  const { products } = sales;
  return {
    ...rest,
    company: {
      ...rest.company,
      logoUrl: SHOP_LOGOS[shop],
      permissions: resolvePermissions("owner"),
    } as Loose,
    members: rest.members.map((member) => ({
      ...member,
      effectivePermissions: resolvePermissions(member.role),
    })),
    sales: {
      ...sales,
      businesses: sales.businesses.map((row) => ({ ...BUSINESS, ...row })),
      products: products.map((row) => ({
        ...PRODUCT,
        imageUrl: productPicture(row.name),
        ...row,
      })),
      orders: sales.orders.map((row) => ({
        ...ORDER,
        ...row,
        neededAt: neededAt(needed?.[row.id]),
        items: row.items.map(
          (
            [product, quantity, unitPriceBdt, choices = []],
            line,
          ): OrderLine => ({
            id: `${row.id}-${line}`,
            productId: products[product]?.id ?? null,
            name:
              products[product] && itemName(products[product].name, choices),
            quantity,
            unitPriceBdt,
            choices,
            note: line === 0 ? (needed?.[row.id]?.itemNote ?? null) : null,
          }),
        ),
      })),
      payments: sales.payments.map((row, i) => ({
        ...PAYMENT,
        id: `payment-${i}`,
        batchId: `payment-${i}`,
        ...row,
      })),
      riders: sales.riders.map((row) => ({ phone: null, ...row })),
      movements: sales.movements.map((row, i) => ({
        id: `movement-${i}`,
        orderId: null,
        note: null,
        createdBy: null,
        ...row,
      })),
      drafts: sales.drafts.map((row) => ({
        ...DRAFT,
        neededAt: neededAt(draftNeeded),
        ...row,
      })),
      settings: { ...sales.settings, aiPictures: false },
      lastInvoice: 0,
    } as unknown as Sales,
    contacts: contacts.map((row) => ({
      ...CONTACT,
      tagIds: [],
      ...row,
    })) as unknown as Contact[],
    messages: messages.map((row, i) => ({
      id: `message-${i}`,
      fromMe: false,
      userId: null,
      replyTo: null,
      isStarred: false,
      isDeleted: false,
      emoji: null,
      ...row,
    })) as unknown as ChatMessage[],
    notes: [
      {
        id: "note-0",
        contactId: contacts[0].id,
        isShared: true,
        content: customerNote ?? "Prefers delivery before noon.",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ] as Note[],
  };
}

/** Everything the demo knows. It lives in memory, so a reload starts over. */
export const db = load(demoShop());
export const shopName = String(db.company.name);

export const me = db.user;
export const memberName = (id: string | null) =>
  db.members.find((member) => member.userId === id)?.name ?? null;

/** Take a change back when it is refused halfway. */
export function inTransaction<T>(change: () => T): T {
  const before = structuredClone(db.sales);
  try {
    return change();
  } catch (error) {
    Object.assign(db.sales, before);
    throw error;
  }
}

export const text = (value: string | null | undefined) => value?.trim() || null;
export const now = () => new Date().toISOString();
export const money = (value: number) => Math.round(value * 100) / 100;
export const sum = <T>(rows: T[], of: (row: T) => number) =>
  rows.reduce((total, row) => total + of(row), 0);

const inDhaka = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Dhaka",
  dateStyle: "short",
});
/** "2026-01-31", as the shop's own calendar has it. */
export const dayOf = (at: string | Date) => inDhaka.format(new Date(at));
/** 0 to 23. */
export const hourOf = (at: string) =>
  new Date(Date.parse(at) + 6 * 3_600_000).getUTCHours();

/** The last digits, equal for 01…, 8801… and +880 1… */
export const lastTen = (phone: string | null | undefined) => {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
};
