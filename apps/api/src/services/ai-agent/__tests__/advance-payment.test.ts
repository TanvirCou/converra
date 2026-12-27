import { describe, expect, it } from "bun:test";
import { advancePaymentInstruction } from "../conversation/advance-payment.js";
import { orderFlowManager } from "../conversation/order-flow.js";
import type {
  ECommercePlatformAdapter,
  OrderBookingPayload,
} from "../ecommerce/ecommerce.interface.js";
import {
  buildSystemPrompt,
  type MerchantPromptContext,
} from "../gemini/prompts.js";
import { merchantKnowledgeService } from "../merchant-knowledge.service.js";

const NUMBER = "01898765432";
const CUSTOMER = "01811223344";
const MOBILE = /01[3-9]\d{8}/g;

const context: MerchantPromptContext = {
  storeName: "Test Store",
  personaName: "Maya",
  personaTone: "friendly",
  businessHoursText: "Always",
  isWithinBusinessHours: true,
  insideDhakaFee: 80,
  subDhakaFee: 120,
  outsideDhakaFee: 150,
  outsideDhakaAdvanceRequired: true,
  outsideDhakaAdvanceAmount: 120,
  paymentMethods: ["Cash on Delivery (COD)", "bKash Merchant", "Nagad"],
};

const createAdapter = (booked: OrderBookingPayload[]) =>
  ({
    checkStock: async () => ({
      allAvailable: true,
      available: true,
      items: [],
    }),
    createOrder: async (payload: OrderBookingPayload) => {
      booked.push(payload);
      return {
        success: true,
        orderId: "9842",
        status: "on-hold",
      };
    },
  }) as unknown as ECommercePlatformAdapter;

async function orderOutsideDhaka(
  contactId: string,
  bkashNumber: string | null,
  settings: Partial<MerchantPromptContext> = {},
  seen: { booked: OrderBookingPayload[]; replies: string[] } = {
    booked: [],
    replies: [],
  },
) {
  const companyId = "company-bkash";
  const session = orderFlowManager.getOrCreateSession(
    companyId,
    contactId,
    "banglish",
  );
  orderFlowManager.addItem(session, {
    productId: "101",
    productName: "Panjabi",
    quantity: 1,
    price: 1850,
  });
  let reply = "";
  for (const message of [
    `Name: Farhan\nPhone: ${CUSTOMER}\nAddress: GEC Circle, Chittagong\nPayment: COD`,
    "Thik ache, ami 120 taka advance dibo",
    "Yes, confirm koren",
  ]) {
    const turn = await orderFlowManager.processMessage({
      companyId,
      contactId,
      message,
      adapter: createAdapter(seen.booked),
      promptContext: { ...context, ...settings, bkashNumber },
    });
    reply = turn.replyText;
    seen.replies.push(reply);
    if (turn.isOrderPlaced) break;
  }
  // The confirmation repeats the customer's own phone, which is not a payee.
  return reply.replaceAll(CUSTOMER, "");
}

describe("Workspace bKash number", () => {
  it("is the only number in the order confirmation", async () => {
    const reply = await orderOutsideDhaka("with-number", NUMBER);
    expect(reply).toContain("#9842");
    expect(reply.match(MOBILE)).toEqual([NUMBER]);
  });

  it("is never replaced by a made-up number when none is saved", async () => {
    const reply = await orderOutsideDhaka("without-number", null);
    expect(reply).toContain("#9842");
    expect(reply).toContain("payment number janiye dibe");
    expect(reply.match(MOBILE)).toBeNull();
  });

  it("reads correctly in every language", () => {
    for (const language of ["bangla", "english", "banglish"] as const) {
      expect(advancePaymentInstruction(120, NUMBER, language)).toContain(
        NUMBER,
      );
      expect(
        advancePaymentInstruction(120, null, language).match(MOBILE),
      ).toBeNull();
    }
  });

  it("reaches the AI instructions, or tells the AI not to give one", () => {
    const withNumber = buildSystemPrompt({ ...context, bkashNumber: NUMBER });
    expect(withNumber).toContain(`Our only bKash number is ${NUMBER}`);
    const without = buildSystemPrompt(context);
    expect(without).toContain("No bKash number is saved");
    expect(without.match(MOBILE)).toBeNull();
  });

  it("asks for no advance when the merchant turned it off", async () => {
    const booked: OrderBookingPayload[] = [];
    const replies: string[] = [];
    await orderOutsideDhaka(
      "advance-off",
      NUMBER,
      { outsideDhakaAdvanceRequired: false },
      { booked, replies },
    );
    expect(replies.at(-1)).toContain("#9842");
    expect(replies.join("\n")).not.toMatch(/advance|অগ্রিম/i);
    expect(replies.join("\n")).not.toContain(NUMBER);
    // The shop must not hold the order for a payment nobody asked for.
    expect(booked[0]?.advanceRequired).toBe(false);
  });

  it("asks for no advance when details and the yes come together", async () => {
    for (const [contactId, required] of [
      ["at-once-on", true],
      ["at-once-off", false],
    ] as const) {
      const session = orderFlowManager.getOrCreateSession(
        "company-bkash",
        contactId,
        "banglish",
      );
      session.slots = {
        ...session.slots,
        customerName: "Farhan",
        phoneNumber: CUSTOMER,
        deliveryAddress: "GEC Circle, Chittagong",
        deliveryZone: "outside_dhaka",
        paymentMethod: "cod",
        customerConfirmed: true,
      };
      orderFlowManager.addItem(session, {
        productId: "101",
        productName: "Panjabi",
        quantity: 1,
        price: 1850,
      });
      const turn = await orderFlowManager.processMessage({
        companyId: "company-bkash",
        contactId,
        message: "Confirm",
        adapter: createAdapter([]),
        promptContext: {
          ...context,
          bkashNumber: NUMBER,
          outsideDhakaAdvanceRequired: required,
        },
      });
      expect(turn.isOrderPlaced).toBe(true);
      expect(turn.replyText.includes(NUMBER)).toBe(required);
    }
  });

  it("keeps the merchant's own advance amount in every reply", async () => {
    const replies: string[] = [];
    await orderOutsideDhaka(
      "custom-amount",
      NUMBER,
      { outsideDhakaAdvanceAmount: 200 },
      { booked: [], replies },
    );
    const text = replies.join("\n");
    expect(text).toContain("#9842");
    expect(text).toContain("৳200");
    expect(text).not.toContain("৳120");
  });

  it("has a default answer that matches the advance setting", async () => {
    const on = await merchantKnowledgeService.getStoreFaqs("c", true);
    const off = await merchantKnowledgeService.getStoreFaqs("c", false);
    expect(JSON.stringify(on)).toContain("advance korte hoy");
    expect(JSON.stringify(off)).toContain("Kono advance lagbe na");
  });
});
