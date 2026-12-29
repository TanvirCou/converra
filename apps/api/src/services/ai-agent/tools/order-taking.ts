/**
 * Taking orders in a chat, from the workspace's own product list.
 *
 * The model only says what the customer asked for. Prices, charges and totals
 * come from the workspace's data, and so does the message about the order: the
 * customer is never told an order is confirmed, because a member decides that.
 */

import {
  BUSINESS_TYPES,
  type DraftGap,
  type Fulfilment,
  findChoice,
  findShort,
  isNeededAt,
  isPastNeed,
  isSoldOut,
  type ItemChoice,
  neededText,
  type OrderDraft,
  productText,
  type SalesSettings,
  shopDay,
  shopTime,
} from "@converra/shared";
import { hasActiveFeature } from "../../billing/entitlements.service.js";
import { getSalesDb, type SalesContext } from "../../sales/context.js";
import {
  cancelOrderDraft,
  type DraftRequest,
  type DraftResult,
  findDecidedDraft,
  findOpenDraft,
  saveOrderDraft,
} from "../../sales/order-drafts.service.js";
import {
  getProducts,
  readProductPicture,
} from "../../sales/products.service.js";
import { getSalesSettings } from "../../sales/settings.service.js";
import { normalizeBdPhoneNumber } from "../conversation/slot-filler.js";
import { detectDeliveryZone } from "../ecommerce/delivery-rules.js";
import type { ChatMessage } from "../gemini/gemini.client.js";
import {
  detectCustomerLanguage,
  type MerchantPromptContext,
  type SupportedLanguage,
} from "../gemini/prompts.js";

import {
  type CustomerPicture,
  lookAlikes,
  picturePrompt,
  pictureText,
} from "./picture-match.js";

type Product = Awaited<ReturnType<typeof getProducts>>[number];
type Fees = Pick<
  MerchantPromptContext,
  "insideDhakaFee" | "subDhakaFee" | "outsideDhakaFee"
>;

/** More than this would crowd the prompt; the best matches are kept. */
const MAX_PRODUCTS = 120;
const MAX_ITEMS = 50;
/** The model learns the count from here down; above it, that is ours. */
const FEW_LEFT = 10;
/** For so long the model is told what became of the last order. */
const DECISION_SHOWN_MS = 24 * 60 * 60_000;

const SAVE = "save_order_request";
const CANCEL = "cancel_order_request";
const PICTURES = "send_product_pictures";
/** More than this in one reply would flood the customer's chat. */
const MAX_PICTURES = 3;
/** What every channel shows as a photo. */
const PHOTO_TYPES = ["image/jpeg", "image/png"];
/** What the model can look at. */
const READABLE_TYPES = [...PHOTO_TYPES, "image/webp"];

const money = (value: number) => `৳${value.toLocaleString("en-US")}`;

interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

/** A picture for the customer, with its name and price underneath. */
export interface ProductPicture {
  name: string;
  caption: string;
  data: Buffer;
  mimeType: string;
}

export interface PictureReply {
  pictures: ProductPicture[];
  /** What to say when the model wrote nothing itself. */
  intro: string;
  /** What could not be sent, for the customer to know. */
  note: string | null;
}

export interface OrderTaking {
  prompt: string;
  /** Names that must reach the customer as they are written. */
  productNames: string[];
  /** Our own pictures of what the customer's picture may show. */
  ownPictures: ChatMessage[];
  /** Named charges that replace the ones of the connection. */
  deliveryFees: SalesSettings["deliveryFees"];
  tools: unknown[];
  /** The message for the customer, or null for a call that is not ours. */
  handle(call: ToolCall): Promise<string | null>;
  /** The pictures the model wants to send, or null for another call. */
  findPictures(call: ToolCall): Promise<PictureReply | null>;
}

/** Null when this workspace does not let the AI take orders. */
export async function loadOrderTaking(
  companyId: string,
  contactId: string,
  /** What was said lately, the newest last. */
  history: ChatMessage[],
  fees: Fees,
  picture: CustomerPicture | null = null,
): Promise<OrderTaking | null> {
  if (!(await hasActiveFeature(companyId, "sales"))) return null;
  const scope = { companyId, db: getSalesDb(companyId) };
  const settings = await getSalesSettings(scope);
  if (!settings.aiOrders) return null;
  const all = await getProducts(scope, { isActive: true });
  if (all.length === 0) return null;

  const [open, decided] = await Promise.all([
    findOpenDraft(scope.db, contactId),
    findDecidedDraft(scope.db, contactId),
  ]);
  const products = pickProducts(
    all,
    [
      ...history.map((message) => message.content),
      pictureText(picture?.features ?? null),
    ].join("\n"),
    open,
  );
  const language = customerLanguage(history);
  const ownPictures = picture
    ? await readOwnPictures(products, picture, (id) =>
        readProductPicture(scope, id),
      )
    : [];
  return {
    ownPictures,
    productNames: products.map((product) => product.name),
    prompt: `${buildOrderPrompt({
      products,
      isPartial: products.length < all.length,
      settings,
      open,
      decided:
        decided && Date.now() - decided.decidedAt.getTime() < DECISION_SHOWN_MS
          ? decided
          : null,
    })}${picture ? picturePrompt(picture) : ""}`,
    deliveryFees: settings.deliveryFees,
    tools: [{ functionDeclarations: declarations(settings) }],
    handle: (call) =>
      handleCall(scope, contactId, call, language, products, settings, fees),
    findPictures: async (call) =>
      settings.aiPictures && call.name === PICTURES
        ? findPictures(call.args, products, language, (id) =>
            readProductPicture(scope, id),
          )
        : null,
  };
}

/** Shown to the model only, so it can tell the same thing from a similar one. */
export async function readOwnPictures(
  products: Product[],
  picture: CustomerPicture,
  read: (productId: string) => Promise<{ data: Buffer; mimeType: string }>,
): Promise<ChatMessage[]> {
  const likely = lookAlikes(products, picture.features).filter(
    ({ product }) => product.imageUrl,
  );
  const found = await Promise.all(
    likely.map(async ({ product, number }): Promise<ChatMessage[]> => {
      const own = await read(product.id).catch(() => null);
      if (!own || !READABLE_TYPES.includes(own.mimeType)) return [];
      return [
        {
          role: "user",
          content: `[From our system, not from the customer: our own picture of product ${number}, ${product.name}]`,
          media: {
            mimeType: own.mimeType,
            base64Data: own.data.toString("base64"),
          },
        },
      ];
    }),
  );
  return found.flat();
}

/** An address or a phone number alone does not show the language. */
export const customerLanguage = (history: ChatMessage[]): SupportedLanguage =>
  detectCustomerLanguage(
    history
      .filter((message) => message.role === "user")
      .slice(-4)
      .map((message) => message.content)
      .join("\n"),
  );

/** The products being talked about first, so a long list still has them. */
export function pickProducts<
  T extends { id: string; name: string; sku?: string | null },
>(
  products: T[],
  recentText: string,
  open: Pick<OrderDraft, "items"> | null = null,
  max = MAX_PRODUCTS,
): T[] {
  if (products.length <= max) return products;
  const said = recentText.toLowerCase();
  const ordered = new Set(open?.items.map((item) => item.productId));
  const score = (product: T) =>
    (ordered.has(product.id) ? 100 : 0) +
    (product.sku && said.includes(product.sku.toLowerCase()) ? 10 : 0) +
    product.name
      .toLowerCase()
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter((word) => word.length > 1 && said.includes(word)).length;
  return products
    .map((product) => ({ product, score: score(product) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(({ product }) => product);
}

const WAYS: Record<Fulfilment, string> = {
  delivery: "delivery",
  pickup: "pickup (the customer collects it)",
  dine_in: "dine_in (eating at a table here)",
};

function describeProduct(
  product: Product,
  index: number,
  withPictures: boolean,
): string {
  const unit = product.unit ? ` per ${product.unit}` : "";
  return [
    `${index + 1}. ${product.name}${product.sku ? ` (code ${product.sku})` : ""}: ${
      product.priceBdt === null
        ? "price not set, the team will tell it"
        : `${money(product.priceBdt)}${unit}`
    }`,
    ...(product.wholesalePriceBdt !== null && product.wholesaleMinQty !== null
      ? [
          `${money(product.wholesalePriceBdt)} each from ${product.wholesaleMinQty}`,
        ]
      : []),
    ...product.options.map(
      (option) =>
        `${option.name} (${option.pick === "one" ? "choose one" : "optional"}): ${option.choices
          .map((c) => (c.priceBdt ? `${c.name} +${money(c.priceBdt)}` : c.name))
          .join(", ")}`,
    ),
    ...(isSoldOut(product)
      ? ["SOLD OUT NOW"]
      : product.stockQty !== null && product.stockQty <= FEW_LEFT
        ? [`only ${product.stockQty} left`]
        : []),
    ...(withPictures && product.imageUrl ? ["has a picture"] : []),
  ].join("; ");
}

function describeOrder(draft: OrderDraft): string {
  return [
    draft.items
      .map(
        (item) =>
          `${item.quantity} x ${item.sourceProductName}${item.note ? ` (item note: ${item.note})` : ""}`,
      )
      .join(", "),
    draft.fulfilment,
    draft.tableName && `table ${draft.tableName}`,
    draft.address && `address: ${draft.address}`,
    draft.phone && `phone: ${draft.phone}`,
    draft.neededAt && `needed: ${draft.neededAt.replace("T", " ")}`,
    draft.note && `note: ${draft.note}`,
  ]
    .filter(Boolean)
    .join("; ");
}

const PICTURE_RULES = `
Rules for pictures:
- When the customer asks to see a product or asks for its photo, call ${PICTURES}. Our system sends the picture with the name and price under it.
- Send pictures only when the customer asks for them, at most ${MAX_PICTURES} at a time. Do not send the same picture again unless they ask again.
- Only a product marked "has a picture" has one. For any other, say that there is no picture of it yet. Never promise one, and never write a link to a picture.
- Write a short sentence in the same reply, and answer anything else they asked there.
`;

/** Models are poor at weekdays, so "Friday" is looked up here. */
const calendar = (now: Date) =>
  Array.from({ length: 8 }, (_, i) => {
    const day = shopDay(now, i);
    return `${neededText(day)} = ${day}`;
  }).join(", ");

export function buildOrderPrompt(input: {
  products: Product[];
  isPartial: boolean;
  settings: SalesSettings;
  open: OrderDraft | null;
  decided: { approved: boolean; orderNumber: string | null } | null;
  now?: Date;
}): string {
  const {
    products,
    isPartial,
    settings,
    open,
    decided,
    now = new Date(),
  } = input;
  const { fulfilments } = BUSINESS_TYPES[settings.businessType ?? "general"];
  const state = open
    ? `The customer has an order request that our team has not confirmed yet: ${describeOrder(open)}.`
    : decided?.approved
      ? `Our team confirmed the customer's last order request${decided.orderNumber ? ` (order ${decided.orderNumber})` : ""}. Do not save it again. Only a new order needs ${SAVE}.`
      : decided
        ? "Our team did not accept the customer's last order request and will write to them about it. Do not save it again unless they ask for something else."
        : "The customer has no order request yet.";
  return `### 🛒 OUR PRODUCTS AND TAKING ORDERS:
These are our products with today's prices. They are verified facts:
${products.map((product, index) => describeProduct(product, index, settings.aiPictures)).join("\n")}
${isPartial ? "This is a part of our list. If a customer asks for something that is not here, say that a team member will check.\n" : "We sell nothing else. Never offer or price anything that is not on this list.\n"}
How customers get it: ${fulfilments.map((way) => WAYS[way]).join(", ")}.
The time here is now ${shopTime(now).replace("T", " ")}. The next days: ${calendar(now)}.
${state}

Rules for orders:
- When the customer clearly says they want to buy something from the list, call ${SAVE} at once, even if the address or phone number is still missing. Our system answers with the price and asks for what is missing.
- A question about price, stock or delivery is not an order. Answer it from the list and do not call ${SAVE}.
- When the customer adds, removes or changes something, or gives an address, phone number, table or choice for their open order request, call ${SAVE} again with ALL items of the order.
- Pass only what the customer said. Never make up a quantity, choice, name, phone number or address. If they gave no quantity for one item, it is 1.
- When the customer says when they need it, pass needed_date and needed_time. Pass the day alone when they gave no time, and ask for the time once. Do not ask when they need it if they did not bring it up.
- A wish for one item, such as less spicy or the words on a cake, is the note of that item. A wish for the whole order is the note of the order.
- When the customer no longer wants the open order request, call ${CANCEL}.
- You can NOT confirm an order. Never say that an order is confirmed, placed, booked or on its way. A team member checks every order request and confirms it.
- Never say that a payment was received. Pass what the customer says about it as payment_claim.
${settings.aiPictures ? PICTURE_RULES : ""}\n`;
}

function declarations(settings: SalesSettings) {
  const { fulfilments } = BUSINESS_TYPES[settings.businessType ?? "general"];
  const areas = settings.deliveryFees.map((fee) => fee.name);
  return [
    {
      name: SAVE,
      description:
        "Write down what the customer wants to buy, for a team member to check and confirm. Also use it for every change to the open order request. Always pass the whole order.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            description: "Every item of the order.",
            items: {
              type: "object",
              properties: {
                product: {
                  type: "integer",
                  description: "The number of the product in the list.",
                },
                quantity: { type: "number" },
                choices: {
                  type: "array",
                  description:
                    "Only choices the customer named, written as in the list.",
                  items: {
                    type: "object",
                    properties: {
                      option: { type: "string", description: "E.g. Size" },
                      choice: { type: "string", description: "E.g. Large" },
                    },
                    required: ["option", "choice"],
                  },
                },
                note: {
                  type: "string",
                  description:
                    "A wish for this item only, in the words of the customer, such as less spicy or the text on a cake.",
                },
              },
              required: ["product", "quantity"],
            },
          },
          fulfilment: {
            type: "string",
            enum: fulfilments,
            description: "Only when the customer said it.",
          },
          customer_name: { type: "string" },
          phone: { type: "string" },
          address: {
            type: "string",
            description: "The delivery address as the customer wrote it.",
          },
          ...(areas.length > 0 && {
            delivery_area: {
              type: "string",
              enum: areas,
              description:
                "The charge that fits the delivery address. Leave it out when unsure.",
            },
          }),
          ...(fulfilments.includes("dine_in") && {
            table: { type: "string", description: "Table name or number." },
          }),
          needed_date: {
            type: "string",
            description:
              'The day the customer needs it, as YYYY-MM-DD. "now" when they had named a day and want it as soon as possible after all. Leave it out when they said nothing about it.',
          },
          needed_time: {
            type: "string",
            description:
              "The time they need it, as HH:MM on a 24-hour clock. Always together with needed_date.",
          },
          note: {
            type: "string",
            description: "Other wishes for the whole order.",
          },
          payment_claim: {
            type: "string",
            description:
              "What the customer says they already paid, with the transaction ID.",
          },
        },
        required: ["items"],
      },
    },
    {
      name: CANCEL,
      description:
        "Withdraw the open order request, when the customer no longer wants it.",
      parameters: { type: "object", properties: {} },
    },
    ...(settings.aiPictures
      ? [
          {
            name: PICTURES,
            description:
              "Send the customer the pictures of products they asked to see.",
            parameters: {
              type: "object",
              properties: {
                products: {
                  type: "array",
                  description: `The numbers of the products in the list, at most ${MAX_PICTURES}.`,
                  items: { type: "integer" },
                },
              },
              required: ["products"],
            },
          },
        ]
      : []),
  ];
}

const said = (value: unknown, max: number): string | undefined =>
  typeof value === "string" || typeof value === "number"
    ? String(value).trim().slice(0, max) || undefined
    : undefined;
const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Undefined leaves the time as it was; null means as soon as possible. */
function readNeededAt(
  args: Record<string, unknown>,
  now: Date,
): { neededAt?: string | null; isBadTime: boolean } {
  const day = said(args.needed_date, 20);
  const time = said(args.needed_time, 20);
  if (day?.toLowerCase() === "now") return { neededAt: null, isBadTime: false };
  if (!day && !time) return { isBadTime: false };
  const value = [day ?? shopDay(now), time?.padStart(5, "0")]
    .filter(Boolean)
    .join("T");
  return isNeededAt(value) && !isPastNeed(value, now)
    ? { neededAt: value, isBadTime: false }
    : { isBadTime: true };
}

/** The model's words checked against the list: it may name only what exists. */
export function readRequest(
  args: Record<string, unknown>,
  products: Product[],
  settings: Pick<SalesSettings, "deliveryFees" | "businessType">,
  fees: Fees,
  now = new Date(),
): {
  request: DraftRequest;
  soldOut: string[];
  tooFew: { name: string; left: number }[];
  notOffered: string[];
  /** The time they gave is over, or is no time at all. */
  isBadTime: boolean;
} {
  const soldOut: string[] = [];
  const notOffered: string[] = [];
  const items: DraftRequest["items"] = [];
  const given = Array.isArray(args.items) ? args.items.slice(0, MAX_ITEMS) : [];
  for (const raw of given) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const product = products[Number(item.product) - 1];
    const quantity = Number(item.quantity);
    if (!product || !(quantity > 0) || quantity > 999_999) continue;
    if (isSoldOut(product)) {
      soldOut.push(product.name);
      continue;
    }
    const named = (Array.isArray(item.choices) ? item.choices : []).flatMap(
      (raw): ItemChoice[] => {
        const { option, choice } = (raw ?? {}) as Record<string, unknown>;
        const offered = product.options.find((o) =>
          same(o.name, String(option ?? "")),
        );
        const found = offered?.choices.find((c) =>
          same(c.name, String(choice ?? "")),
        );
        if (offered && found)
          return [{ option: offered.name, name: found.name }];
        const wanted = said(choice, 60);
        if (wanted) notOffered.push(`${product.name} (${wanted})`);
        return [];
      },
    );
    // In the order of the menu, and one of each where one has to be chosen.
    const choices = product.options.flatMap((option) => {
      const picked = option.choices.filter((c) =>
        named.some((n) => n.option === option.name && n.name === c.name),
      );
      return (option.pick === "one" ? picked.slice(0, 1) : picked).map((c) => ({
        option: option.name,
        name: c.name,
      }));
    });
    items.push({
      product,
      quantity,
      choices: choices.filter((choice) => findChoice(product.options, choice)),
      note: said(item.note, 300),
    });
  }

  const short = findShort(
    products,
    items.map((item) => ({ productId: item.product.id, ...item })),
  );

  const address = said(args.address, 500);
  const area = said(args.delivery_area, 60);
  const phone = normalizeBdPhoneNumber(said(args.phone, 40));
  const { neededAt, isBadTime } = readNeededAt(args, now);
  const { fulfilments } = BUSINESS_TYPES[settings.businessType ?? "general"];
  return {
    soldOut,
    tooFew: short.map((p) => ({ name: p.name, left: p.stockQty ?? 0 })),
    notOffered,
    isBadTime,
    request: {
      items: items.filter(
        (item) => !short.some((p) => p.id === item.product.id),
      ),
      fulfilment: fulfilments.find((way) => way === args.fulfilment),
      customerName: said(args.customer_name, 200),
      phone: phone.isValid ? phone.normalizedPhone : undefined,
      address,
      tableName: said(args.table, 60),
      deliveryFeeBdt: feeFor(settings.deliveryFees, fees, area, address),
      note: said(args.note, 1000),
      neededAt,
      paymentClaim: said(args.payment_claim, 300),
    },
  };
}

/** Undefined leaves the charge as it was; null means nobody knows it yet. */
function feeFor(
  saved: SalesSettings["deliveryFees"],
  fees: Fees,
  area: string | undefined,
  address: string | undefined,
): number | null | undefined {
  if (saved.length > 0) {
    const fee = area && saved.find(({ name }) => same(name, area));
    return fee ? fee.priceBdt : address ? null : undefined;
  }
  if (!address) return undefined;
  const zone = detectDeliveryZone(address);
  return zone === "inside_dhaka"
    ? fees.insideDhakaFee
    : zone === "sub_dhaka"
      ? fees.subDhakaFee
      : zone === "outside_dhaka"
        ? fees.outsideDhakaFee
        : null;
}

/** Picks from the list, so only a product of this workspace can be sent. */
export async function findPictures(
  args: Record<string, unknown>,
  products: Product[],
  language: SupportedLanguage,
  read: (productId: string) => Promise<{ data: Buffer; mimeType: string }>,
): Promise<PictureReply> {
  const words = WORDS[language === "mixed" ? "bangla" : language];
  const numbers = Array.isArray(args.products) ? args.products : [];
  const chosen = [...new Set(numbers.map(Number))]
    .flatMap((number) => products[number - 1] ?? [])
    .slice(0, MAX_PICTURES);
  if (chosen.length === 0) {
    return { pictures: [], intro: words.whichPicture, note: null };
  }
  const missing: string[] = [];
  const found = await Promise.all(
    chosen.map(async (product): Promise<ProductPicture[]> => {
      const picture = product.imageUrl
        ? await read(product.id).catch(() => null)
        : null;
      if (picture && PHOTO_TYPES.includes(picture.mimeType)) {
        const { name } = product;
        return [{ name, caption: productText(product), ...picture }];
      }
      missing.push(product.name);
      return [];
    }),
  );
  const pictures = found.flat();
  return {
    pictures,
    intro: pictures.length > 0 ? words.pictures : "",
    note: missing.length > 0 ? words.noPicture(missing.join(", ")) : null,
  };
}

/** For a picture that was announced and then could not be sent. */
export const pictureFailed = (language: SupportedLanguage, name: string) =>
  WORDS[language === "mixed" ? "bangla" : language].noPicture(name);

async function handleCall(
  scope: Pick<SalesContext, "companyId" | "db">,
  contactId: string,
  call: ToolCall,
  language: SupportedLanguage,
  products: Product[],
  settings: SalesSettings,
  fees: Fees,
): Promise<string | null> {
  const words = WORDS[language === "mixed" ? "bangla" : language];
  if (call.name === CANCEL) {
    return (await cancelOrderDraft(scope, contactId))
      ? words.cancelled
      : words.nothingToCancel;
  }
  if (call.name !== SAVE) return null;
  const { request, soldOut, tooFew, notOffered, isBadTime } = readRequest(
    call.args,
    products,
    settings,
    fees,
  );
  const refused = [
    ...(soldOut.length > 0 ? [words.soldOut(soldOut.join(", "))] : []),
    ...tooFew.map(({ name, left }) => words.tooFew(name, left)),
    ...(notOffered.length > 0 ? [words.notOffered(notOffered.join(", "))] : []),
    ...(isBadTime ? [words.badTime] : []),
  ];
  // Nothing on the list was named, so the open order stays as it is.
  if (request.items.length === 0) {
    return [...refused, words.whatElse].join("\n");
  }
  const result = await saveOrderDraft(scope, contactId, settings, request);
  return [...refused, orderReply(result, language)].join("\n");
}

// ── Words for the customer ──────────────────────────────────────────────────

interface Words {
  got: string;
  delivery: string;
  deliveryLater: string;
  total: string;
  address: string;
  savedAddress: string;
  phone: string;
  table: string;
  needed: string;
  badTime: string;
  pickup: string;
  priceLater: string;
  need: (things: string) => string;
  gap: (gap: DraftGap) => string | null;
  willConfirm: string;
  handled: string;
  cancelled: string;
  nothingToCancel: string;
  soldOut: (names: string) => string;
  tooFew: (name: string, left: number) => string;
  notOffered: (names: string) => string;
  whatElse: string;
  pictures: string;
  noPicture: (names: string) => string;
  whichPicture: string;
}

const WORDS: Record<Exclude<SupportedLanguage, "mixed">, Words> = {
  banglish: {
    got: "Ji, apnar order request likhe niyechi:",
    delivery: "Delivery charge",
    deliveryLater: "Delivery charge amader team janiye dibe.",
    total: "Mot",
    address: "Thikana",
    savedAddress:
      "Apnar ager thikanay pathano hobe. Onno thikana hole ekhane likhun.",
    phone: "Phone",
    table: "Table",
    needed: "Kokhon lagbe",
    badTime:
      "Dukkhito, order ta kokhon lagbe bujhte pari nai, ba oi shomoy par hoye geche. Din ar shomoy ta abar bolben?",
    pickup: "Apni nije eshe niben.",
    priceLater: "dam team janabe",
    need: (things) => `Order ta complete korte ar lagbe: ${things}.`,
    gap: (gap) =>
      ({
        fulfilment: "delivery naki nije eshe niben",
        address: "delivery thikana",
        phone: "mobile number",
        table: "table number",
        choice: `${gap.item} er ${gap.option}`,
        price: null,
      })[gap.need],
    willConfirm:
      "Amader team ekbar dekhe order ta confirm korbe. Kisu bodlate chaile ekhanei likhun.",
    handled:
      "Ji, apnar ei order ta amader team er kache ache. Ora ekhanei apnake janabe.",
    cancelled: "Thik ache, order request ta batil kore diyechi.",
    nothingToCancel:
      "Batil korar moto kono opekkhaman order request nei. Confirm kora order niye amader team apnar sathe kotha bolbe.",
    soldOut: (names) => `Dukkhito, ekhon stock e nei: ${names}.`,
    tooFew: (name, left) =>
      `Dukkhito, ${name} ekhon ${left} ta ache, tai eta order e likhi nai. Koyta nite chan bolben?`,
    notOffered: (names) => `Dukkhito, eta amader list e nei: ${names}.`,
    whatElse: "Apni kon product ta koyta nite chan, bolben?",
    pictures: "Ji, chobi pathacchi.",
    noPicture: (names) =>
      `Dukkhito, eitar chobi ekhon pathate parchi na: ${names}.`,
    whichPicture: "Apni kon product er chobi dekhte chan, bolben?",
  },
  bangla: {
    got: "জি, আপনার অর্ডার রিকোয়েস্ট লিখে নিয়েছি:",
    delivery: "ডেলিভারি চার্জ",
    deliveryLater: "ডেলিভারি চার্জ আমাদের টিম জানিয়ে দেবে।",
    total: "মোট",
    address: "ঠিকানা",
    savedAddress: "আপনার আগের ঠিকানায় পাঠানো হবে। অন্য ঠিকানা হলে এখানে লিখুন।",
    phone: "ফোন",
    table: "টেবিল",
    needed: "কখন লাগবে",
    badTime:
      "দুঃখিত, অর্ডারটি কখন লাগবে বুঝতে পারিনি, বা সেই সময় পার হয়ে গেছে। দিন আর সময়টি আবার বলবেন?",
    pickup: "আপনি নিজে এসে নেবেন।",
    priceLater: "দাম টিম জানাবে",
    need: (things) => `অর্ডারটি সম্পূর্ণ করতে আর লাগবে: ${things}।`,
    gap: (gap) =>
      ({
        fulfilment: "ডেলিভারি নাকি নিজে এসে নেবেন",
        address: "ডেলিভারি ঠিকানা",
        phone: "মোবাইল নম্বর",
        table: "টেবিল নম্বর",
        choice: `${gap.item}-এর ${gap.option}`,
        price: null,
      })[gap.need],
    willConfirm:
      "আমাদের টিম একবার দেখে অর্ডারটি কনফার্ম করবে। কিছু বদলাতে চাইলে এখানেই লিখুন।",
    handled: "জি, আপনার এই অর্ডারটি আমাদের টিমের কাছে আছে। তারা এখানেই আপনাকে জানাবে।",
    cancelled: "ঠিক আছে, অর্ডার রিকোয়েস্টটি বাতিল করে দিয়েছি।",
    nothingToCancel:
      "বাতিল করার মতো কোনো অপেক্ষমাণ অর্ডার রিকোয়েস্ট নেই। কনফার্ম করা অর্ডার নিয়ে আমাদের টিম আপনার সাথে কথা বলবে।",
    soldOut: (names) => `দুঃখিত, এখন স্টকে নেই: ${names}।`,
    tooFew: (name, left) =>
      `দুঃখিত, ${name} এখন ${left}টি আছে, তাই এটি অর্ডারে লিখিনি। কয়টি নিতে চান, বলবেন?`,
    notOffered: (names) => `দুঃখিত, এটি আমাদের লিস্টে নেই: ${names}।`,
    whatElse: "আপনি কোন প্রোডাক্ট কয়টি নিতে চান, বলবেন?",
    pictures: "জি, ছবি পাঠাচ্ছি।",
    noPicture: (names) => `দুঃখিত, এটির ছবি এখন পাঠাতে পারছি না: ${names}।`,
    whichPicture: "আপনি কোন প্রোডাক্টের ছবি দেখতে চান, বলবেন?",
  },
  english: {
    got: "I have written down your order request:",
    delivery: "Delivery charge",
    deliveryLater: "Our team will tell you the delivery charge.",
    total: "Total",
    address: "Address",
    savedAddress:
      "It goes to your earlier address. Write here if it should go elsewhere.",
    phone: "Phone",
    table: "Table",
    needed: "Needed",
    badTime:
      "Sorry, I did not understand when you need it, or that time is already over. Which day and time would you like?",
    pickup: "You will collect it yourself.",
    priceLater: "our team will tell you the price",
    need: (things) => `To complete it, please send: ${things}.`,
    gap: (gap) =>
      ({
        fulfilment: "whether you want delivery or will collect it",
        address: "the delivery address",
        phone: "your mobile number",
        table: "the table number",
        choice: `the ${gap.option} of the ${gap.item}`,
        price: null,
      })[gap.need],
    willConfirm:
      "Our team will check it and confirm the order. To change something, just write here.",
    handled: "Our team already has this order and will write to you here.",
    cancelled: "All right, I have cancelled the order request.",
    nothingToCancel:
      "There is no waiting order request to cancel. Our team will talk to you about an order that is already confirmed.",
    soldOut: (names) => `Sorry, sold out right now: ${names}.`,
    tooFew: (name, left) =>
      `Sorry, only ${left} of ${name} left, so I did not write it down. How many would you like?`,
    notOffered: (names) => `Sorry, we do not have this: ${names}.`,
    whatElse: "Which product would you like, and how many?",
    pictures: "Sure, here is the picture.",
    noPicture: (names) =>
      `Sorry, I cannot send a picture of this right now: ${names}.`,
    whichPicture: "Which product would you like to see?",
  },
};

/** What the customer is told after their order was written down. */
export function orderReply(
  result: DraftResult,
  language: SupportedLanguage,
): string {
  const words = WORDS[language === "mixed" ? "bangla" : language];
  if (result.status === "handled") return words.handled;
  const { draft, savedAddress } = result;
  const delivery = draft.fulfilment === "delivery";
  const asks = draft.gaps.flatMap((gap) => words.gap(gap) ?? []);
  // A total without a price or a size would be wrong.
  const priced = draft.gaps.every(
    ({ need }) => need !== "price" && need !== "choice",
  );
  return [
    words.got,
    ...draft.items.flatMap((item) => [
      item.unitPriceBdt === null
        ? `• ${item.quantity} x ${item.sourceProductName} (${words.priceLater})`
        : `• ${item.quantity} x ${item.sourceProductName} = ${money(
            Math.round(item.quantity * item.unitPriceBdt * 100) / 100,
          )}`,
      ...(item.note ? [`   ${item.note}`] : []),
    ]),
    ...(delivery && draft.deliveryFeeBdt !== null
      ? [`${words.delivery}: ${money(draft.deliveryFeeBdt)}`]
      : []),
    ...(priced ? [`${words.total}: ${money(draft.totalBdt)}`] : []),
    ...(delivery &&
    draft.deliveryFeeBdt === null &&
    (draft.address || savedAddress)
      ? [words.deliveryLater]
      : []),
    ...(delivery && draft.address
      ? [`${words.address}: ${draft.address}`]
      : savedAddress
        ? [words.savedAddress]
        : []),
    ...(delivery && draft.phone ? [`${words.phone}: ${draft.phone}`] : []),
    ...(draft.tableName ? [`${words.table}: ${draft.tableName}`] : []),
    ...(draft.fulfilment === "pickup" ? [words.pickup] : []),
    ...(draft.neededAt
      ? [`${words.needed}: ${neededText(draft.neededAt)}`]
      : []),
    "",
    asks.length > 0 ? words.need(asks.join(", ")) : words.willConfirm,
  ].join("\n");
}
