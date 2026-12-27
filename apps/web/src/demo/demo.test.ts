import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { answerDemo } from "./index";
import { db } from "./store";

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

  test("changes nothing when it refuses", async () => {
    const orders = db.sales.orders.length;
    const before = stockOf();
    const result = await sales("createChatOrder", newOrder(before + 1));
    expect(result.success).toBe(false);
    expect(db.sales.orders).toHaveLength(orders);
    expect(stockOf()).toBe(before);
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

  test("holds no real people or addresses", () => {
    const data = readFileSync(new URL("./data.json", import.meta.url), "utf8");
    const emails = data.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    expect(
      emails.filter((e) => !/@(example\.com|s\.whatsapp\.net)$/.test(e)),
    ).toEqual([]);
  });
});
