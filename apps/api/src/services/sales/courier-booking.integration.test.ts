import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { db } from "@converra/database";
import { ROLE_PERMISSION_PRESETS } from "@converra/shared";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
} from "../tenant.service.js";
import { createBusiness } from "./businesses.service.js";
import { getSalesDb, type SalesContext } from "./context.js";
import {
  handleSteadfastWebhook,
  syncSteadfastOrders,
} from "./courier.service.js";
import {
  bookCourier,
  getCourierReady,
  releaseCourier,
} from "./courier-booking.service.js";
import { createOrder, getOrder } from "./orders.service.js";
import { recordPayment } from "./payments.service.js";
import {
  assignRider,
  getDeliveries,
  saveRider,
  updateDelivery,
} from "./riders.service.js";
import { sealSecret } from "./secrets.js";
import {
  getOrderStages,
  saveOrderStages,
  setOrderStage,
} from "./stages.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

type Parcel = Record<string, string | number>;

describe("booking a courier", () => {
  const companyId = crypto.randomUUID();
  const realFetch = globalThis.fetch;
  let ctx: SalesContext;
  let customer: string;
  let orderCount = 0;

  /** A courier that takes each invoice once, like the real one. */
  const courier = {
    parcels: new Map<string, { id: number; status: string; sent: Parcel }>(),
    posts: 0,
    looks: [] as string[],
    /** What goes wrong with the next booking. */
    trouble: null as null | "silent" | "lost" | "broken" | Response,
    down: false,
  };

  const order = async (more: Partial<Parameters<typeof createOrder>[1]> = {}) =>
    (
      await createOrder(ctx, {
        businessId: customer,
        externalOrderId: `C-${++orderCount}`,
        items: [{ sourceProductName: "Cap", quantity: 2, unitPriceBdt: 250 }],
        ...more,
      })
    ).orderId;
  const read = async (id: string) => {
    const found = await getOrder(ctx, id);
    if (!found) throw new Error("missing order");
    return found;
  };
  const change = (id: string, values: Record<string, unknown>) =>
    ctx.db
      .updateTable("salesOrders")
      .set(values)
      .where("id", "=", id)
      .execute();
  beforeAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await createTenantSchema(companyId);
    ctx = {
      companyId,
      userId: crypto.randomUUID(),
      role: "owner",
      permissions: ROLE_PERMISSION_PRESETS.owner,
      entitlements: {
        planName: "Test",
        limits: { businesses: null, ordersPerMonth: null },
        canWrite: true,
      } as never,
      db: getSalesDb(companyId),
      canSeeContact: async () => true,
    };
    customer = (
      await createBusiness(ctx, {
        name: "Karim",
        phoneRaw: "+880 1711-000111",
        address: "House 5, Mirpur, Dhaka",
      })
    ).businessId;
  });
  beforeEach(() => {
    courier.trouble = null;
    courier.down = false;
    courier.posts = 0;
    courier.looks = [];
    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("https://portal.packzy.com/api/v1")) {
        return realFetch(input, init);
      }
      if (courier.down) throw new Error("no connection");
      if (init?.method !== "POST") {
        const key = decodeURIComponent(url.split("/").at(-1) ?? "");
        courier.looks.push(key);
        const parcel = [...courier.parcels].find(
          ([invoice, { id }]) => invoice === key || String(id) === key,
        )?.[1];
        return parcel
          ? Response.json({ status: 200, delivery_status: parcel.status })
          : Response.json({ message: "Not found" }, { status: 404 });
      }
      const { trouble } = courier;
      courier.trouble = null;
      courier.posts++;
      if (trouble instanceof Response) return trouble;
      if (trouble === "lost") throw new Error("connection reset");
      if (trouble === "broken") {
        return new Response("<html>Bad gateway</html>", { status: 502 });
      }
      const sent = JSON.parse(String(init.body)) as Parcel;
      const invoice = String(sent.invoice);
      if (courier.parcels.has(invoice)) {
        return Response.json({
          status: 400,
          errors: { invoice: ["The invoice has already been taken."] },
        });
      }
      const id = 1000 + courier.parcels.size;
      courier.parcels.set(invoice, { id, status: "in_review", sent });
      if (trouble === "silent") throw new Error("timed out");
      return Response.json({
        status: 200,
        message: "Consignment has been created successfully.",
        consignment: {
          consignment_id: id,
          invoice,
          tracking_code: `T${id}`,
          status: "in_review",
        },
      });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  afterAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await clearTenantConnection(companyId);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
      .execute(db);
  });

  integrationTest("needs a connected account", async () => {
    const id = await order();
    expect(await getCourierReady(ctx)).toEqual({ ready: false });
    await expect(bookCourier(ctx, id)).rejects.toThrow("Connect Steadfast");
    await ctx.db
      .insertInto("salesCourierConfigs")
      .values({
        provider: "steadfast",
        apiKey: sealSecret(companyId, "steadfast_api_key", "test-key"),
        secretKey: sealSecret(companyId, "steadfast_secret_key", "test-secret"),
        isActive: true,
      })
      .execute();
    expect(await getCourierReady(ctx)).toEqual({ ready: true });
  });

  integrationTest("sends what is due, and only once", async () => {
    const stages = await getOrderStages(ctx);
    await saveOrderStages(ctx, [
      ...stages.filter((s) => s.status === "PENDING"),
      { name: "With courier", status: "PENDING", deliveryOnly: true },
      ...stages.filter((s) => s.status !== "PENDING"),
    ]);
    const id = await order();
    await recordPayment(ctx, {
      id: crypto.randomUUID(),
      orderId: id,
      kind: "payment",
      amountBdt: 100,
      method: "bkash",
    });
    await change(id, { note: "Call first" });
    // Someone else is sending it, or the server stopped halfway.
    await change(id, { courierRequestedAt: new Date() });
    expect((await read(id)).courier?.state).toBe("sending");
    await expect(bookCourier(ctx, id)).rejects.toThrow("right now");
    await expect(releaseCourier(ctx, id)).rejects.toThrow("right now");
    await change(id, { courierRequestedAt: null });
    // Two members press at the same moment.
    const both = await Promise.allSettled([
      bookCourier(ctx, id),
      bookCourier(ctx, id),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(courier.posts).toBe(1);
    const saved = await read(id);
    expect(courier.parcels.get(saved.externalOrderId ?? "")?.sent).toEqual({
      invoice: saved.externalOrderId ?? "",
      recipient_name: "Karim",
      recipient_phone: "01711000111",
      recipient_address: "House 5, Mirpur, Dhaka",
      cod_amount: 400,
      note: "Call first",
      item_description: "2 x Cap",
    });
    expect(saved.stage?.name).toBe("With courier");
    expect(saved.status).toBe("PENDING");
    expect(saved.courier).toMatchObject({
      state: "booked",
      status: "in_review",
      collectBdt: 400,
    });
    expect(saved.courier?.trackingCode).toStartWith("T1");
    // The courier has yet to pay the shop.
    expect(saved.balance.dueBdt).toBe(400);
    await expect(bookCourier(ctx, id)).rejects.toThrow("already has");
    expect((await getDeliveries(ctx)).orders.map((o) => o.id)).not.toContain(
      id,
    );
  });

  integrationTest("refuses what the courier could not deliver", async () => {
    const id = await order();
    const refused = (
      input: Parameters<typeof bookCourier>[2],
      message: string,
    ) => expect(bookCourier(ctx, id, input)).rejects.toThrow(message);
    await refused({ phone: "12345" }, "11-digit");
    await refused({ address: "x".repeat(251) }, "Shorten");
    await refused({ collectBdt: 501 }, "Only ৳500 is due");
    await change(id, { fulfilment: "pickup" });
    await refused({}, "does not want");
    // Imported: nobody recorded what is due.
    await change(id, { fulfilment: null, tracksPayment: false });
    await refused({}, "how much the courier should collect");
    const rider = (await saveRider(ctx, { name: "Rahim" })).riderId;
    await assignRider(ctx, id, rider);
    await refused({ collectBdt: 0 }, "A rider has this order");
    expect(courier.posts).toBe(0);
    // A rider who failed does not stand in the way.
    await updateDelivery(ctx, id, { step: "fail", reason: "Too far" });
    await bookCourier(ctx, id, {
      name: "Karim Mia",
      phone: "01811 000222",
      address: "Road 2, Sylhet",
      collectBdt: 300,
      note: "",
    });
    const saved = await read(id);
    expect(saved).toMatchObject({
      rider: null,
      deliveryPhone: "01811000222",
      deliveryAddress: "Road 2, Sylhet",
    });
    const sent = courier.parcels.get(saved.externalOrderId ?? "")?.sent;
    expect(sent).toMatchObject({
      recipient_name: "Karim Mia",
      recipient_phone: "01811000222",
      cod_amount: 300,
    });
    expect(sent).not.toHaveProperty("note");
    await expect(assignRider(ctx, id, rider)).rejects.toThrow("courier");
  });

  integrationTest(
    "tells why the courier refused, then tries again",
    async () => {
      const id = await order();
      courier.trouble = Response.json(
        { errors: { recipient_phone: ["The phone is not valid."] } },
        { status: 422 },
      );
      await expect(bookCourier(ctx, id)).rejects.toThrow(
        "Steadfast refused the parcel: The phone is not valid.",
      );
      expect((await read(id)).courier).toBeNull();
      courier.trouble = Response.json({ message: "No" }, { status: 401 });
      await expect(bookCourier(ctx, id)).rejects.toThrow("saved keys");
      await bookCourier(ctx, id);
      const { externalOrderId } = await read(id);
      // Refusals do not use up the order's number.
      expect(courier.parcels.has(externalOrderId ?? "")).toBe(true);
    },
  );

  integrationTest("never sends twice when an answer is lost", async () => {
    const arrived = await order();
    await change(arrived, { fulfilment: "delivery" });
    courier.trouble = "silent";
    await expect(bookCourier(ctx, arrived)).rejects.toThrow("did not answer");
    expect((await read(arrived)).courier?.state).toBe("unsure");
    const rider = (await saveRider(ctx, { name: "Jamal" })).riderId;
    await expect(assignRider(ctx, arrived, rider)).rejects.toThrow("courier");
    expect(
      (await getDeliveries(ctx)).orders.find((o) => o.id === arrived),
    ).toMatchObject({ courierUnsure: true });
    courier.down = true;
    await expect(bookCourier(ctx, arrived)).rejects.toThrow("did not answer");
    courier.down = false;
    await bookCourier(ctx, arrived);
    expect(courier.posts).toBe(1);
    expect((await read(arrived)).courier).toMatchObject({
      state: "booked",
      consignmentId: null,
      collectBdt: 500,
    });

    for (const trouble of ["lost", "broken"] as const) {
      const lost = await order();
      courier.trouble = trouble;
      await expect(bookCourier(ctx, lost)).rejects.toThrow("did not answer");
      await bookCourier(ctx, lost);
      const saved = await read(lost);
      expect(saved.courier?.consignmentId).toBeTruthy();
      expect(courier.parcels.has(saved.externalOrderId ?? "")).toBe(true);
    }
  });

  integrationTest("learns the parcel number from a webhook", async () => {
    const id = await order({ externalOrderId: "ORDER #7/নতুন" });
    courier.trouble = "silent";
    await expect(bookCourier(ctx, id)).rejects.toThrow("did not answer");
    const invoice = `ORD-${id.slice(0, 8)}`;
    const parcel = courier.parcels.get(invoice);
    const scope = { ...ctx };
    await handleSteadfastWebhook(scope, {
      invoice,
      consignment_id: parcel?.id,
      status: "pending",
    });
    expect(await read(id)).toMatchObject({
      courier: {
        state: "booked",
        status: "pending",
        consignmentId: String(parcel?.id),
      },
    });
    await handleSteadfastWebhook(scope, { invoice, status: "delivered" });
    expect((await read(id)).status).toBe("COMPLETED");
    await expect(releaseCourier(ctx, id)).rejects.toThrow("already delivered");
  });

  integrationTest("takes a parcel back and sends a new one", async () => {
    const id = await order();
    await bookCourier(ctx, id);
    const first = await read(id);
    const number = first.externalOrderId ?? "";
    const old = courier.parcels.get(number);
    if (old) old.status = "cancelled";
    await syncSteadfastOrders(ctx);
    expect((await read(id)).status).toBe("CANCELLED");

    const open = (await getOrderStages(ctx))[0].id;
    await releaseCourier(ctx, id);
    await setOrderStage(ctx, id, open);
    // Late news of the old parcel, and a check for all open orders.
    const late = { invoice: number, status: "cancelled" };
    await handleSteadfastWebhook(ctx, late);
    await handleSteadfastWebhook(ctx, { ...late, consignment_id: old?.id });
    courier.looks = [];
    await syncSteadfastOrders(ctx);
    expect(courier.looks).not.toContain(number);
    expect(await read(id)).toMatchObject({ status: "PENDING", courier: null });

    await bookCourier(ctx, id);
    expect(courier.parcels.has(`${number}-2`)).toBe(true);
    await handleSteadfastWebhook(ctx, { ...late, consignment_id: old?.id });
    const again = await read(id);
    expect(again.status).toBe("PENDING");
    expect(again.courier?.consignmentId).not.toBe(first.consignmentId);
    // The new parcel's own news still counts.
    await handleSteadfastWebhook(ctx, {
      invoice: `${number}-2`,
      status: "delivered",
    });
    expect((await read(id)).status).toBe("COMPLETED");
  });

  integrationTest(
    "keeps checking an order until its answer is final",
    async () => {
      const id = await order();
      await bookCourier(ctx, id);
      const parcel = courier.parcels.get(
        (await read(id)).externalOrderId ?? "",
      );
      if (!parcel) throw new Error("missing parcel");

      parcel.status = "unknown";
      expect(await syncSteadfastOrders(ctx)).toMatchObject({ unknownCount: 1 });
      expect((await read(id)).status).toBe("PENDING");

      parcel.status = "delivered_approval_pending";
      await syncSteadfastOrders(ctx);
      expect((await read(id)).status).toBe("COMPLETED");
      parcel.status = "cancelled";
      await syncSteadfastOrders(ctx);
      expect((await read(id)).status).toBe("CANCELLED");

      await bookCourier(ctx, await order());
      courier.down = true;
      await expect(syncSteadfastOrders(ctx)).rejects.toThrow("did not answer");
    },
  );

  integrationTest("keeps apart two orders with one number", async () => {
    const one = await order({ externalOrderId: "SAME" });
    const two = await order({ externalOrderId: "SAME", source: "website" });
    await bookCourier(ctx, one);
    await bookCourier(ctx, two);
    const [a, b] = [await read(one), await read(two)];
    expect(a.consignmentId).not.toBe(b.consignmentId);
    await handleSteadfastWebhook(ctx, { invoice: "SAME", status: "delivered" });
    expect((await read(one)).status).toBe("COMPLETED");
    expect((await read(two)).status).toBe("PENDING");
  });
});
