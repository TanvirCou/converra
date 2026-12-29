import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isForLater, productUnitPrice, shopDay } from "@converra/shared";
import { demoShop } from "../lib/demo";

// The distributor, whose data is used as it was recorded.
globalThis.sessionStorage = {
  getItem: () => "distributor",
} as unknown as Storage;
const { answerDemo } = await import("./index");
const { db, load, sum } = await import("./store");

// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
type Body = any;

async function call(path: string, method = "GET", body?: unknown) {
  const response = await answerDemo(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Body };
}
async function sales(name: string, ...args: unknown[]): Promise<Body> {
  const { body } = await call(`/sales/actions/${name}`, "POST", { args });
  return body;
}

const oil = () => {
  const found = db.sales.products.find((p) => p.name.startsWith("Soybean Oil"));
  if (!found) throw new Error("The sample data has no soybean oil");
  return found;
};
const stockOf = () => oil().stockQty ?? 0;
const newOrder = (quantity: number) => ({
  id: crypto.randomUUID(),
  contactId: null,
  customer: { name: "Test Store", phone: "01700009999", type: "Shop" },
  fulfilment: "delivery",
  address: "House 1, Road 2, Mirpur, Dhaka",
  items: [{ productId: oil().id, quantity, unitPriceBdt: 800 }],
});

describe("the demo", () => {
  test("counts the notifications nobody has seen yet", async () => {
    const count = async () =>
      (await call("/notifications/count")).body.data.unreadCount;
    const list = async () => (await call("/notifications")).body;
    const { data: rows, meta } = await list();
    expect([rows.length, meta.unreadCount, await count()]).toEqual([3, 2, 2]);
    await call(`/notifications/${rows[0].id}/read`, "PATCH");
    expect(await count()).toBe(1);
    expect((await call("/notifications?unreadOnly=true")).body.data).toEqual([
      rows[1],
    ]);
    await call("/notifications/read-all", "POST");
    expect(await count()).toBe(0);
  });

  test("records access changes and deleted messages", async () => {
    const member = db.members.find((m) => m.role === "member");
    if (!member) throw new Error("The sample data has no member");
    const path = `/companies/${db.companyId}/members/${member.userId}`;
    const latest = async () => (await call("/audit")).body.data[0];

    await call(`${path}/permissions`, "PATCH", { can_export: true });
    expect(await latest()).toMatchObject({
      action: "member.permissions_changed",
      details: { memberName: member.name, given: "export" },
    });
    await call(path, "PATCH", { role: "moderator" });
    expect((await latest()).details).toMatchObject({
      oldRole: "member",
      newRole: "moderator",
    });
    await call(path, "PATCH", { role: "member" });
    await call(`/messages/${db.messages[0].id}`, "DELETE");
    expect((await latest()).action).toBe("message.deleted");
    db.messages[0].isDeleted = false;
    expect((await call("/audit?action=user.login")).body.data).toHaveLength(1);
  });

  test("carries an order from the shelf to the paid delivery", async () => {
    const before = stockOf();
    const { orderId } = await sales("createChatOrder", newOrder(3));
    expect(stockOf()).toBe(before - 3);

    const payment = {
      id: crypto.randomUUID(),
      orderId,
      kind: "payment",
      amountBdt: 1000,
      method: "bkash",
    };
    expect(await sales("recordPayment", payment)).toMatchObject({
      success: true,
    });
    // Sent twice, counted once.
    await sales("recordPayment", payment);
    expect(db.sales.payments.filter((p) => p.orderId === orderId)).toHaveLength(
      1,
    );

    const [rider] = db.sales.riders;
    await sales("assignRider", orderId, rider.id);
    const day = await call(`/rider/${db.companyId}`);
    expect(day.status).toBe(404); // without the rider's own link
    const response = await answerDemo(`/rider/${db.companyId}`, {
      headers: { Authorization: `Bearer ${rider.id}` },
    });
    expect(await response.text()).toContain(orderId);

    const cash = (await sales("getDeliveries")).riders.find(
      (r: Body) => r.id === rider.id,
    ).cashBdt;
    await sales("updateDelivery", orderId, {
      step: "deliver",
      cashBdt: 1400,
    });
    const after = await sales("getDeliveries");
    expect(after.riders.find((r: Body) => r.id === rider.id).cashBdt).toBe(
      cash + 1400,
    );
    expect((await sales("getOrder", orderId)).status).toBe("COMPLETED");
  });

  test("keeps, changes and removes the picture of a product", async () => {
    const { id, name } = oil();
    const picture = async () =>
      (await sales("getProducts")).find((p: Body) => p.id === id).imageUrl;
    const drawn = await picture();
    expect(drawn).toStartWith("data:image/svg+xml,");
    await sales("updateProduct", id, { name });
    expect(await picture()).toBe(drawn);
    await sales("updateProduct", id, { name, imageDataUrl: "data:new" });
    expect(await picture()).toBe("data:new");
    await sales("updateProduct", id, { name, imageDataUrl: null });
    expect(await picture()).toBeNull();
    oil().imageUrl = drawn;
  });

  test("changes nothing when it refuses", async () => {
    const orders = db.sales.orders.length;
    const before = stockOf();
    const result = await sales("createChatOrder", newOrder(before + 1));
    expect(result.success).toBe(false);
    expect(db.sales.orders).toHaveLength(orders);
    expect(stockOf()).toBe(before);
  });

  test("keeps the day an order is needed and the wish for an item", async () => {
    const wish = { ...newOrder(1).items[0], note: "Open the box first" };
    const neededAt = `${shopDay(Date.now(), 4)}T17:00`;
    const { orderId: id } = await sales("createChatOrder", {
      ...newOrder(1),
      items: [wish],
      neededAt,
    });
    const read = async () =>
      (await sales("getOrderBoard")).orders.find((o: Body) => o.id === id);
    const shown = { neededAt, items: [{ note: wish.note }] };
    expect(await read()).toMatchObject(shown);
    const stops = (await sales("getDeliveries")).orders;
    expect(stops.at(-1)).toMatchObject({ id, ...shown });

    const { items } = await sales("getOrder", id);
    await sales("updateOrder", { id, items });
    expect(await read()).toMatchObject(shown);
    await sales("updateOrder", { id, items, neededAt: null });
    expect((await read()).neededAt).toBeNull();
    await sales("cancelOrder", id);
  });

  test("always has an order for a later day to show", async () => {
    const { orders } = await sales("getOrderBoard");
    const days = orders.flatMap((o: Body) => o.neededAt ?? []);
    expect(days).toHaveLength(2);
    expect(days.every((day: string) => isForLater(day))).toBe(true);
    const shop = load("shop").sales.orders.filter((o) => o.neededAt);
    expect(shop).toHaveLength(2);
    expect(shop.flatMap((o) => o.items.flatMap((i) => i.note ?? []))).toEqual([
      "Gift wrap it, please",
    ]);
  });

  test("puts the goods of a cancelled order back", async () => {
    const before = stockOf();
    const { orderId } = await sales("createChatOrder", newOrder(2));
    await sales("cancelOrder", orderId);
    expect(stockOf()).toBe(before);
  });

  test("answers every sales action, except what needs a real service", () => {
    const read = (path: string) =>
      readFileSync(new URL(path, import.meta.url), "utf8");
    const demo = read("./index.ts");
    const asked = [
      ...read("../sales/api.ts").matchAll(
        /(?:action|suggest)<[^"]*?\(\s*"(\w+)"/g,
      ),
    ].map((match) => match[1]);
    expect(asked.length).toBeGreaterThan(40);
    expect(
      asked.filter((name) => !new RegExp(`\\b${name}\\b`).test(demo)),
    ).toEqual([
      "saveMapSettings",
      "testMapProvider",
      "syncGoogleMapsPinsChunk",
      "previewAndGeocodeChunk",
      "commitImportBatch",
      "testSteadfastConnection",
      "saveSteadfastApiCredentials",
      "saveWebhookSettings",
      "rotateWebhookUrl",
      "disconnectSteadfastCourier",
      "syncSteadfastOrders",
    ]);
  });

  test("offers only this customer's orders for an invoice", async () => {
    const order = db.sales.orders.find((o) => o.contactId && o.totalAmountBdt);
    if (!order) throw new Error("The sample data has no chat order");
    const { contactId } = await sales("getOrderChat", order.id);
    expect(contactId).toBe(order.contactId);
    const mine = await sales("getContactInvoices", contactId, order.id);
    expect(mine).toMatchObject([{ id: order.id }]);
    const other = db.contacts.find((c) => c.id !== contactId);
    expect(await sales("getContactInvoices", other?.id, order.id)).toEqual([]);
    expect((await sales("getInvoiceLogo")).dataUrl).toStartWith("data:image/");
  });

  test("applies the AI rules for all lines, or a line's own", async () => {
    const path = "/ai-agent/connections";
    const lines = async () => (await call(`${path}/overview`)).body.data;
    const [first, second] = await lines();
    const names = async () =>
      (await lines()).slice(0, 2).map((line: Body) => line.personaName);
    await call(`${path}/all/settings`, "PUT", { personaName: "Rina" });
    expect(await names()).toEqual(["Rina", "Rina"]);
    const own = `${path}/${second.connectionId}/settings`;
    await call(own, "PUT", { personaName: "Karim" });
    expect(await names()).toEqual(["Rina", "Karim"]);
    expect((await lines())[1].hasOwnRules).toBe(true);
    await call(own, "DELETE");
    expect(await names()).toEqual(["Rina", "Rina"]);
    expect(first.hasOwnRules).toBe(false);
  });

  test("keeps AI pictures off until someone turns them on", async () => {
    expect((await sales("getSalesSettings")).aiPictures).toBe(false);
    await sales("saveSalesSettings", { aiPictures: true });
    expect((await sales("getSalesSettings")).aiPictures).toBe(true);
    await sales("saveSalesSettings", { aiPictures: false });
  });

  test("sends the picture of a product into a chat", async () => {
    const chat = db.contacts.find((c) => !c.assignedTo);
    if (!chat) throw new Error("The sample data has no unassigned chat");
    const { dataUrl } = await sales("getProductPicture", oil().id);
    expect(dataUrl).toBe(oil().imageUrl);

    const upload = async (type: string) => {
      const body = new FormData();
      body.append("file", new File(["photo"], "a", { type }));
      const response = await answerDemo("/media/upload", {
        method: "POST",
        body,
      });
      return { status: response.status, body: (await response.json()) as Body };
    };
    expect((await upload("application/pdf")).status).toBe(403);
    const { mediaUrl } = (await upload("image/jpeg")).body;
    const { body } = await call("/messages", "POST", {
      contactId: chat.id,
      content: "Oil",
      messageType: "image",
      mediaUrl,
    });
    expect(body.message).toMatchObject({
      contactId: chat.id,
      messageType: "image",
      content: "Oil",
      metadata: { mediaUrl: `data:image/jpeg;base64,${btoa("photo")}` },
    });
    chat.assignedTo = null;
  });

  test("keeps a message in its chat, and says what is switched off", async () => {
    const chat = db.contacts.find((c) => !c.assignedTo);
    if (!chat) throw new Error("The sample data has no unassigned chat");
    const sent = await call("/messages", "POST", {
      contactId: chat.id,
      content: "On its way",
    });
    expect(sent.status).toBe(200);
    const { body } = await call(`/conversations/${chat.id}/messages`);
    expect(body.data.messages[0].content).toBe("On its way");

    const refused = await call("/whatsapp/connections", "POST", {});
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain("switched off in the demo");
  });

  test("shows the same sales numbers on the dashboard as in Sales", async () => {
    const before = await sales("getSalesToday");
    expect(before).toMatchObject({
      openOrders: (await sales("getOrderBoard")).total,
      dueBdt: (await sales("getCustomerDues", "", 1)).totalDueBdt,
      aiOrders: (await sales("getOrderDrafts")).open.length,
    });
    const { orderId } = await sales("createChatOrder", newOrder(2));
    const after = await sales("getSalesToday");
    expect(after.openOrders).toBe(before.openOrders + 1);
    expect(after.soldTodayBdt).toBe(before.soldTodayBdt + 1600);
    await sales("cancelOrder", orderId);
    expect(await sales("getSalesToday")).toEqual(before);
  });

  test("pages the payments and dues, and finds who owes", async () => {
    const first = await sales("getCustomerDues", "", 1);
    const second = await sales("getCustomerDues", "", 2);
    expect(first.customers).toHaveLength(10);
    expect(second.totalDueBdt).toBe(first.totalDueBdt);
    expect(second.customers[0].dueBdt).toBeLessThanOrEqual(
      first.customers[9].dueBdt,
    );
    const last = second.customers.at(-1);
    const found = await sales("getCustomerDues", last.phone, 1);
    expect(found.customers).toContainEqual(last);
    const month = await sales("getPaymentsReceived", "month", 1);
    expect(month.payments.length).toBe(Math.min(10, month.paymentCount));
    const end = await sales("getPaymentsReceived", "month", 9999);
    expect(end.page).toBe(Math.ceil(month.paymentCount / 10));
  });

  test("keeps the access given to a member, and can reset it", async () => {
    const company = db.company.id;
    const team = async () =>
      (await call(`/companies/${company}/members`)).body.data as Body[];
    const member = (await team()).find((m) => m.role === "member");
    const access = `/companies/${company}/members/${member.userId}/permissions`;
    const now = async () =>
      (await team()).find((m) => m.userId === member.userId)
        .effectivePermissions;
    expect(await now()).toMatchObject({
      can_view_orders: true,
      can_edit_orders: false,
    });
    await call(access, "PATCH", { can_edit_orders: true });
    expect((await now()).can_edit_orders).toBe(true);
    await call(`${access}/reset`, "POST", {});
    expect((await now()).can_edit_orders).toBe(false);
  });

  test("holds no real people or addresses", () => {
    const data = readFileSync(new URL("./data.json", import.meta.url), "utf8");
    const emails = data.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    expect(
      emails.filter((e) => !/@(example\.com|s\.whatsapp\.net)$/.test(e)),
    ).toEqual([]);
  });

  test("answers the message mix like the rest of the dashboard", async () => {
    const days = "?startDate=2026-12-01&endDate=2026-12-28";
    const mix = await call(`/analytics/message-types${days}`);
    const { body } = await call(`/analytics/messages${days}`);
    const total = body.data.stats.reduce(
      (sum: number, day: Body) => sum + day.sent + day.received,
      0,
    );
    expect(mix.status).toBe(200);
    expect(mix.body.data).toEqual(
      total > 0 ? [{ type: "text", count: total }] : [],
    );
  });

  test("reports how fast customers got a reply", async () => {
    const { body } = await call("/analytics/response-time");
    const trend = await call("/analytics/response-time/trend");
    const late = await call("/analytics/sla-breaches");
    const { totalConversations, withinSlaCount } = body.data;
    expect(totalConversations).toBeGreaterThan(0);
    expect(
      trend.body.data.trend.reduce(
        (sum: number, day: Body) => sum + day.conversationCount,
        0,
      ),
    ).toBe(totalConversations);
    expect(late.body.data.breaches.length).toBe(
      totalConversations - withinSlaCount,
    );
  });

  test("has an answer for every report the app asks for", async () => {
    const asked = ["lib/api/analytics.ts", "hooks/analytics/useAnalytics.ts"]
      .map((file) =>
        readFileSync(new URL(`../${file}`, import.meta.url), "utf8"),
      )
      .flatMap((code) => code.match(/\/analytics\/[a-z/-]+/g) ?? []);
    expect(asked.length).toBeGreaterThan(8);
    for (const path of new Set(asked)) {
      expect({ path, status: (await call(path)).status }).toEqual({
        path,
        status: 200,
      });
    }
  });
});

describe("the online food business of the demo", () => {
  const kitchen = load("food");
  const { sales } = kitchen;
  const open = sales.orders.filter((o) => o.status === "PENDING");

  test("cooks from a menu with pictures, and counts only what it keeps", () => {
    expect(sales.settings.businessType).toBe("restaurant");
    expect(sales.products.every((p) => p.imageUrl)).toBe(true);
    expect(
      sales.products.filter((p) => p.stockQty !== null).map((p) => p.name),
    ).toEqual(["Vanilla Cupcakes", "Frozen Paratha"]);
    expect(sales.products.filter((p) => !p.isAvailable)).toHaveLength(1);
  });

  test("keeps nothing of the distributor's, and sends nothing by courier", () => {
    // The plans name every feature there is.
    const {
      capabilities: _,
      auditActions: __,
      billing: ___,
      ...rest
    } = kitchen;
    expect(
      JSON.stringify(rest).match(
        /Meghna|Meghla|Soybean|Miniket|noodles|detergent|wholesale price|Traders|Bazar|\d+ cans|courier|steadfast|trackingCode":"/gi,
      ),
    ).toBeNull();
  });

  test("has a kitchen screen worth looking at", () => {
    expect(sales.stages.map((stage) => stage.name)).toEqual([
      "New",
      "Cooking",
      "Ready",
      "On the way",
      "Delivered",
      "Cancelled",
    ]);
    const steps = new Set(sales.stages.map((stage) => stage.id));
    expect(open.every((o) => o.stageId && steps.has(o.stageId))).toBe(true);
    expect(open.filter((o) => o.neededAt)).toHaveLength(3);
    expect(open.filter((o) => o.fulfilment === "pickup")).toHaveLength(1);
    const cake = open.find((o) => (o.neededAt ?? "") > shopDay(Date.now(), 2));
    expect(cake?.items[0]).toMatchObject({
      name: expect.stringContaining("Chocolate Cake"),
      note: "Write: Happy Birthday Nabila",
    });
    for (const o of open) {
      expect(Date.now() - Date.parse(o.createdAt)).toBeLessThan(75 * 60_000);
    }
  });

  test("lets the AI promise the total its order has", () => {
    const [draft] = sales.drafts;
    const items = sum(draft.items, (i) => i.quantity * (i.unitPriceBdt ?? 0));
    expect(items + (draft.deliveryFeeBdt ?? 0)).toBe(1080);
    expect(draft.neededAt).toEndWith("T20:00");
    expect(draft.items[0].note).toBe("Less spicy");
    expect(kitchen.messages.some((m) => m.content.includes("৳1,080"))).toBe(
      true,
    );
  });
});

describe("the online shop of the demo", () => {
  const shop = load("shop");
  const { sales } = shop;

  test("sells products in sizes and colours to people", () => {
    expect(sales.settings.businessType).toBe("shop");
    expect(sales.products).toHaveLength(10);
    expect(sales.products.every((p) => p.imageUrl)).toBe(true);
    expect(sales.products.some((p) => p.wholesalePriceBdt)).toBe(false);
    expect(sales.businesses.every((b) => b.customerType === "person")).toBe(
      true,
    );
  });

  test("keeps nothing of the distributor's", () => {
    const { capabilities: _, ...rest } = shop;
    expect(
      JSON.stringify(rest).match(
        /Meghna|Soybean|Miniket|noodles|detergent|wholesale price|Traders|Bazar|\d+ cans/gi,
      ),
    ).toBeNull();
    expect(shop.company.name).toBe("Meghla Fashion");
  });

  test.each(["shop", "food"] as const)(
    "adds up in the %s: prices, totals, payments, cash on delivery and stock",
    (kind) => {
      const { sales } = load(kind);
      for (const order of sales.orders) {
        for (const line of order.items) {
          const product = sales.products.find((p) => p.id === line.productId);
          if (!product) throw new Error("An order of an unknown product");
          expect(productUnitPrice(product, line.choices, line.quantity)).toBe(
            line.unitPriceBdt,
          );
        }
        expect(order.totalAmountBdt).toBe(
          sum(order.items, (l) => l.quantity * l.unitPriceBdt) +
            order.deliveryFeeBdt,
        );
        const paid = sum(
          sales.payments.filter((p) => p.orderId === order.id),
          (p) => p.amountBdt,
        );
        expect(paid).toBeLessThanOrEqual(order.totalAmountBdt ?? 0);
        if (order.status === "PENDING" && order.consignmentId) {
          expect(order.codAmount).toBe((order.totalAmountBdt ?? 0) - paid);
        }
      }
      expect(sales.payments.every((p) => p.amountBdt > 0)).toBe(true);
      for (const product of sales.products) {
        const moves = sales.movements.filter((m) => m.productId === product.id);
        expect(sum(moves, (m) => m.quantity)).toBe(product.stockQty ?? 0);
      }
    },
  );

  test("puts every open order at a step the shop has", () => {
    const steps = new Set(sales.stages.map((stage) => stage.id));
    expect(sales.stages.map((stage) => stage.name)).toEqual([
      "New",
      "Confirmed",
      "Packed",
      "With courier",
      "Delivered",
      "Cancelled",
    ]);
    const open = sales.orders.filter((o) => o.status === "PENDING");
    expect(open.length).toBeGreaterThan(5);
    expect(open.every((o) => o.stageId && steps.has(o.stageId))).toBe(true);
    const riders = new Set(sales.riders.map((rider) => rider.id));
    expect(open.every((o) => !o.riderId || riders.has(o.riderId))).toBe(true);
  });

  test("lets the AI promise the total its order has", () => {
    const [draft] = sales.drafts;
    const items = sum(draft.items, (i) => i.quantity * (i.unitPriceBdt ?? 0));
    expect(items + (draft.deliveryFeeBdt ?? 0)).toBe(3020);
    expect(
      shop.messages.some(
        (m) => m.contactId === draft.contactId && m.content.includes("৳3,020"),
      ),
    ).toBe(true);
    // As the API writes it: whoever packs the order must see the size.
    const written = [...draft.items.map((i) => i.sourceProductName)];
    expect(written).toEqual([
      "Block Print Kurti (M, Teal)",
      "Shoulder Bag (Tan)",
    ]);
    const sized = sales.orders
      .flatMap((o) => o.items)
      .find((l) => l.choices[0]);
    expect(sized?.name).toEndWith(")");
  });

  test("is the business that opens first", () => {
    const { sessionStorage } = globalThis;
    globalThis.sessionStorage = { getItem: () => null } as unknown as Storage;
    expect(demoShop()).toBe("shop");
    globalThis.sessionStorage = sessionStorage;
    expect(demoShop()).toBe("distributor");
  });
});
