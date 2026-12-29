import { describe, expect, it } from "bun:test";
import type { OrderDraft, SalesSettings } from "@converra/shared";
import { buildSystemPrompt } from "../gemini/prompts.js";
import {
  buildOrderPrompt,
  customerLanguage,
  findPictures,
  orderReply,
  pickProducts,
  readRequest,
} from "../tools/order-taking.js";

const settings = {
  businessType: "restaurant",
  deliveryFees: [],
} as unknown as SalesSettings;
const fees = { insideDhakaFee: 80, subDhakaFee: 120, outsideDhakaFee: 150 };
const product = (name: string, more = {}) =>
  ({
    id: name,
    name,
    unit: null,
    priceBdt: 200,
    options: [],
    wholesalePriceBdt: null,
    wholesaleMinQty: null,
    isAvailable: true,
    stockQty: null,
    imageUrl: null,
    ...more,
  }) as never;
const burger = product("Burger", {
  options: [
    {
      name: "Size",
      pick: "one",
      choices: [
        { name: "Regular", priceBdt: 0 },
        { name: "Large", priceBdt: 80 },
      ],
    },
    {
      name: "Extras",
      pick: "any",
      choices: [{ name: "Cheese", priceBdt: 30 }],
    },
  ],
});
const list = [burger, product("Tea", { isAvailable: false }), product("ভাত")];
const draft = (more: Partial<OrderDraft> = {}): OrderDraft => ({
  id: "d",
  contactId: "c",
  revision: 1,
  customerName: null,
  phone: "01711000001",
  fulfilment: "delivery",
  tableName: null,
  address: "Mirpur 10",
  deliveryFeeBdt: 60,
  items: [
    {
      productId: "Burger",
      sourceProductName: "Burger (Large)",
      quantity: 2,
      unitPriceBdt: 280,
      choices: [{ option: "Size", name: "Large" }],
    },
  ],
  gaps: [],
  note: null,
  neededAt: null,
  paymentClaim: null,
  totalBdt: 620,
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...more,
});
const reply = (
  more: Partial<OrderDraft>,
  language: "banglish" | "english" | "bangla" | "mixed" = "english",
) =>
  orderReply(
    { status: "saved", draft: draft(more), savedAddress: false },
    language,
  );

describe("reading what the model passed", () => {
  it("keeps only products and choices that exist", () => {
    const read = readRequest(
      {
        items: [
          {
            product: 1,
            quantity: 2,
            unit_price: 1,
            choices: [
              { option: "extras", choice: "cheese" },
              { option: "Size", choice: "LARGE" },
              { option: "Size", choice: "Huge" },
            ],
          },
          { product: 2, quantity: 1 },
          { product: 99, quantity: 1 },
          { product: 3, quantity: -4 },
          null,
        ],
        phone: "+880 1711-000001",
        fulfilment: "drone",
      },
      list,
      settings,
      fees,
    );
    expect(read.request.items).toHaveLength(1);
    expect(read.request.items[0]).toMatchObject({
      quantity: 2,
      choices: [
        { option: "Size", name: "Large" },
        { option: "Extras", name: "Cheese" },
      ],
    });
    expect(read.request.fulfilment).toBeUndefined();
    expect(read.request.phone).toBe("01711000001");
    expect(read.soldOut).toEqual(["Tea"]);
    expect(read.notOffered).toEqual(["Burger (Huge)"]);
  });

  it("reads when it is needed, and refuses a time that is over", () => {
    // 2:12 PM in Bangladesh, on a Tuesday.
    const now = new Date("2026-12-29T08:12:00Z");
    const needed = (date?: unknown, time?: unknown) => {
      const { request, isBadTime } = readRequest(
        { items: [], needed_date: date, needed_time: time },
        list,
        settings,
        fees,
        now,
      );
      return isBadTime ? "bad" : request.neededAt;
    };
    expect(needed("2027-01-01", "17:00")).toBe("2027-01-01T17:00");
    expect(needed("2027-01-01", "9:30")).toBe("2027-01-01T09:30");
    expect(needed("2027-01-01")).toBe("2027-01-01");
    expect(needed("2026-12-29")).toBe("2026-12-29");
    expect(needed(undefined, "18:00")).toBe("2026-12-29T18:00");
    // Said nothing, or no longer a set day.
    expect(needed()).toBeUndefined();
    expect(needed("now")).toBeNull();
    expect(needed("2026-12-29", "13:00")).toBe("bad");
    expect(needed("2026-12-28")).toBe("bad");
    expect(needed("Friday", "17:00")).toBe("bad");
    expect(needed("2027-01-01", "5 PM")).toBe("bad");
  });

  it("keeps the wish for one item with that item", () => {
    const { request } = readRequest(
      {
        items: [
          { product: 1, quantity: 1, note: " Less spicy " },
          { product: 3, quantity: 1 },
        ],
      },
      list,
      settings,
      fees,
    );
    expect(request.items.map((item) => item.note)).toEqual([
      "Less spicy",
      undefined,
    ]);
  });

  it("ignores a phone number that is not one", () => {
    const { request } = readRequest(
      { items: [], phone: "12345" },
      list,
      settings,
      fees,
    );
    expect(request.phone).toBeUndefined();
  });

  it("takes the delivery charge from the workspace, never the model", () => {
    const fee = (args: object, deliveryFees: SalesSettings["deliveryFees"]) =>
      readRequest(
        { items: [], delivery_fee: 5, ...args },
        list,
        { ...settings, deliveryFees },
        fees,
      ).request.deliveryFeeBdt;
    const named = [{ name: "Near", priceBdt: 40 }];
    expect(fee({ delivery_area: "near" }, named)).toBe(40);
    expect(fee({ address: "Mirpur 10, Dhaka" }, named)).toBeNull();
    expect(fee({}, named)).toBeUndefined();
    expect(fee({ address: "Mirpur 10, Dhaka" }, [])).toBe(80);
    expect(fee({ address: "Sylhet" }, [])).toBe(150);
    expect(fee({ address: "House 4" }, [])).toBeNull();
  });
});

describe("the message about an order", () => {
  it("shows the total and says the team confirms it", () => {
    const text = reply({});
    expect(text).toContain("2 x Burger (Large) = ৳560");
    expect(text).toContain("Total: ৳620");
    expect(text).toContain("Our team will check it and confirm the order");
  });

  it("asks for what is missing, without a total that would be wrong", () => {
    const text = reply(
      {
        address: null,
        gaps: [
          { need: "choice", item: "Burger", option: "Size" },
          { need: "address" },
        ],
      },
      "banglish",
    );
    expect(text).toContain("Burger er Size, delivery thikana");
    expect(text).not.toContain("Mot:");
    expect(text).not.toContain("confirm korbe");
  });

  it("never claims a confirmed order in any language", () => {
    for (const language of [
      "banglish",
      "bangla",
      "mixed",
      "english",
    ] as const) {
      expect(reply({}, language)).not.toMatch(
        /order confirmed|has been confirmed|confirm kora hoyeche|কনফার্ম করা হয়েছে/i,
      );
    }
  });
});

describe("the prompt", () => {
  const prompt = (more = {}) =>
    buildOrderPrompt({
      products: list,
      isPartial: false,
      settings,
      open: null,
      decided: null,
      ...more,
    });

  it("lists prices, choices and what is sold out", () => {
    const text = prompt();
    expect(text).toContain(
      "1. Burger: ৳200; Size (choose one): Regular, Large +৳80; Extras (optional): Cheese +৳30",
    );
    expect(text).toContain("2. Tea: ৳200; SOLD OUT NOW");
    expect(text).toContain("can NOT confirm an order");
  });

  it("knows the open order and the team's decision", () => {
    expect(prompt({ open: draft() })).toContain(
      "2 x Burger (Large); delivery; address: Mirpur 10; phone: 01711000001",
    );
    expect(
      prompt({ decided: { approved: true, orderNumber: "ORD-1" } }),
    ).toContain("(order ORD-1). Do not save it again");
  });

  it("replaces the no-catalog rule and the charges only when orders are on", () => {
    const context = {
      storeName: "S",
      personaName: "Maya",
      personaTone: "friendly" as const,
      businessHoursText: "",
      isWithinBusinessHours: true,
      ...fees,
      outsideDhakaAdvanceRequired: false,
      outsideDhakaAdvanceAmount: 0,
      paymentMethods: [],
    };
    const off = buildSystemPrompt(context);
    expect(off).toContain("No Store or Catalog Assumptions");
    expect(off).toContain("* Inside Dhaka: ৳80\n  * Dhaka Suburbs: ৳120");
    const on = buildSystemPrompt({
      ...context,
      orders: {
        prompt: prompt(),
        deliveryFees: [{ name: "Near", priceBdt: 40 }],
      },
    });
    expect(on).not.toContain("No Store or Catalog Assumptions");
    expect(on).toContain("* Near: ৳40");
    expect(on).not.toContain("Inside Dhaka: ৳80");
  });
});

describe("a long product list", () => {
  it("keeps what is being talked about and what is ordered", () => {
    const many = Array.from({ length: 300 }, (_, i) => ({
      id: String(i),
      name: `Item${i} ${i === 250 ? "কাচ্চি" : "plain"}`,
    }));
    const picked = pickProducts(
      many,
      "ekta কাচ্চি lagbe",
      { items: [{ productId: "299" }] as never },
      10,
    );
    expect(picked).toHaveLength(10);
    expect(picked.map((p) => p.id).slice(0, 2)).toEqual(["299", "250"]);
  });
});

describe("the customer's language", () => {
  it("is not taken from a bare phone number or address", () => {
    expect(
      customerLanguage([
        { role: "user", content: "vai duita burger lagbe" },
        { role: "model", content: "Please send the address" },
        { role: "user", content: "01711000001" },
      ]),
    ).toBe("banglish");
  });
});

describe("counted stock", () => {
  const products = [
    product("Few", { stockQty: 3 }),
    product("Gone", { stockQty: 0 }),
    product("Many", { stockQty: 500 }),
  ];
  const prompt = buildOrderPrompt({
    products,
    isPartial: false,
    settings,
    open: null,
    decided: null,
  });

  it("tells the model what runs out, not how much there is", () => {
    expect(prompt).toContain("Few: ৳200; only 3 left");
    expect(prompt).toContain("Gone: ৳200; SOLD OUT NOW");
    expect(prompt).not.toContain("500");
  });

  it("writes down nothing the shop does not have", () => {
    const { request, soldOut, tooFew } = readRequest(
      {
        items: [
          { product: 1, quantity: 2 },
          { product: 1, quantity: 2 },
          { product: 2, quantity: 1 },
          { product: 3, quantity: 4 },
        ],
      },
      products,
      settings,
      fees,
    );
    expect(request.items.map((item) => item.product.name)).toEqual(["Many"]);
    expect(soldOut).toEqual(["Gone"]);
    expect(tooFew).toEqual([{ name: "Few", left: 3 }]);
  });
});

describe("showing pictures", () => {
  const photo = { data: Buffer.from("x"), mimeType: "image/jpeg" };
  const shown = [1, 2, 3, 4, 5].map((n) =>
    product(`P${n}`, { imageUrl: "https://files.example/p" }),
  );

  it("sends at most three, once each, with our own price", async () => {
    const { pictures, note } = await findPictures(
      { products: [2, 2, 1, 0, -1, 1.5, "x", 77, 3, 4] },
      shown,
      "english",
      async () => photo,
    );
    expect(pictures.map((p) => p.caption)).toEqual([
      "P2\n৳200",
      "P1\n৳200",
      "P3\n৳200",
    ]);
    expect(note).toBeNull();
  });

  it("says so when a picture is missing, unreadable or no photo", async () => {
    const { pictures, intro, note } = await findPictures(
      { products: [1, 2, 3] },
      [product("None"), ...shown],
      "english",
      async (id) => {
        if (id === "P1") throw new Error("gone");
        return { ...photo, mimeType: "image/webp" };
      },
    );
    expect(pictures).toEqual([]);
    expect(intro).toBe("");
    expect(note).toContain("None, P1, P2");
  });

  it("asks which product when none was named", async () => {
    const { intro } = await findPictures(
      {},
      shown,
      "english",
      async () => photo,
    );
    expect(intro).toBe("Which product would you like to see?");
  });
});

describe("an order for another day", () => {
  const order = {
    neededAt: "2027-01-01T17:00",
    items: draft().items.map((item) => ({ ...item, note: "Less spicy" })),
  };

  it("tells the model the date, and what the order says already", () => {
    const prompt = buildOrderPrompt({
      products: list,
      isPartial: false,
      settings,
      open: draft(order),
      decided: null,
      now: new Date("2026-12-29T08:12:00Z"),
    });
    expect(prompt).toContain("now 2026-12-29 14:12");
    expect(prompt).toContain("Fri 1 Jan = 2027-01-01");
    expect(prompt).toContain("needed: 2027-01-01 17:00");
    expect(prompt).toContain("(item note: Less spicy)");
  });

  it("is read back to the customer in their language", () => {
    expect(reply(order)).toContain("Needed: Fri 1 Jan, 5:00 PM");
    expect(reply(order)).toContain("\n   Less spicy\n");
    expect(reply(order, "banglish")).toContain("Kokhon lagbe: Fri 1 Jan");
    expect(reply(order, "bangla")).toContain("কখন লাগবে: Fri 1 Jan");
    expect(reply({})).not.toContain("Needed");
  });
});
