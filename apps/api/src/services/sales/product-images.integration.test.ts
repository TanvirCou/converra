import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { db } from "@converra/database";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
} from "../tenant.service.js";
import { salesActions } from "./actions.js";
import { getSalesDb, type SalesContext } from "./context.js";
import { getInvoiceLogo } from "./invoice-chat.service.js";
import {
  bulkDeleteProducts,
  createProduct,
  getProductPicture,
  getProducts,
  updateProduct,
} from "./products.service.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

const png = `data:image/png;base64,${Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]).toString("base64")}`;
const notAPicture = `data:image/png;base64,${Buffer.from("%PDF-1.4 hello world").toString("base64")}`;

describe("product pictures", () => {
  const companyId = crypto.randomUUID();
  const ctx = { companyId } as SalesContext;
  /** What object storage holds now. */
  const stored = new Map<string, unknown>();
  let storageFails = false;
  let send: { mockRestore: () => void };

  beforeAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await createTenantSchema(companyId);
    ctx.db = getSalesDb(companyId);
  });
  afterAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    clearTenantConnection(companyId);
    await sql`DROP SCHEMA IF EXISTS ${sql.id(getSchemaName(companyId))} CASCADE`.execute(
      db,
    );
  });
  beforeEach(() => {
    stored.clear();
    storageFails = false;
    send = spyOn(S3Client.prototype, "send").mockImplementation((async (
      command: unknown,
    ) => {
      if (storageFails) throw new Error("storage is down");
      if (command instanceof PutObjectCommand) {
        stored.set(String(command.input.Key), command.input.Body);
      }
      if (command instanceof GetObjectCommand) {
        const body = stored.get(String(command.input.Key));
        return { Body: { transformToByteArray: async () => body } };
      }
      if (command instanceof DeleteObjectCommand) {
        stored.delete(String(command.input.Key));
      }
      return {};
    }) as never);
  });
  afterEach(() => send.mockRestore());

  const picture = async (id: string) =>
    (await getProducts(ctx)).find((p) => p.id === id)?.imageUrl;

  integrationTest("keeps, replaces and removes a picture", async () => {
    const { productId } = await createProduct(ctx, {
      name: "Tea",
      imageDataUrl: png,
    });
    const [first] = stored.keys();
    expect(first).toStartWith(`media/${companyId}/`);
    expect(await picture(productId)).toContain(first);

    // Saving other fields leaves the picture alone.
    await updateProduct(ctx, productId, { name: "Green tea" });
    expect(await picture(productId)).toContain(first);

    await updateProduct(ctx, productId, { name: "Tea", imageDataUrl: png });
    const [second] = stored.keys();
    expect(stored.size).toBe(1);
    expect(second).not.toBe(first);
    expect(await picture(productId)).toContain(second);

    await updateProduct(ctx, productId, { name: "Tea", imageDataUrl: null });
    expect(stored.size).toBe(0);
    expect(await picture(productId)).toBeNull();
  });

  integrationTest("hands out the picture to send in a chat", async () => {
    const { productId } = await createProduct(ctx, {
      name: "Salt",
      imageDataUrl: png,
    });
    expect(await getProductPicture(ctx, productId)).toEqual({ dataUrl: png });
    storageFails = true;
    await expect(getProductPicture(ctx, productId)).rejects.toThrow(
      "The picture could not be loaded.",
    );
    storageFails = false;
    await updateProduct(ctx, productId, { name: "Salt", imageDataUrl: null });
    await expect(getProductPicture(ctx, productId)).rejects.toThrow(
      "no picture any more",
    );
  });

  integrationTest("puts the workspace logo on invoices", async () => {
    // No such workspace row, or one without a logo, is an invoice without one.
    expect(await getInvoiceLogo(ctx)).toEqual({ dataUrl: null });
    const key = `media/${companyId}/logo.png`;
    await db
      .insertInto("companies")
      .values({
        id: companyId,
        name: "Logo shop",
        schema_name: getSchemaName(companyId),
        logo_key: key,
      } as never)
      .execute();
    try {
      stored.set(key, Buffer.from(png.split(",")[1] ?? "", "base64"));
      expect(await getInvoiceLogo(ctx)).toEqual({ dataUrl: png });
      storageFails = true;
      expect(await getInvoiceLogo(ctx)).toEqual({ dataUrl: null });
    } finally {
      await db.deleteFrom("companies").where("id", "=", companyId).execute();
    }
  });

  integrationTest("drops the picture along with its product", async () => {
    const { productId } = await createProduct(ctx, {
      name: "Rice",
      imageDataUrl: png,
    });
    await bulkDeleteProducts(ctx, [productId]);
    expect(stored.size).toBe(0);
  });

  integrationTest("leaves nothing behind when a save fails", async () => {
    await expect(
      updateProduct(ctx, crypto.randomUUID(), {
        name: "Gone",
        imageDataUrl: png,
      }),
    ).rejects.toThrow("Product not found.");
    expect(stored.size).toBe(0);

    const { productId } = await createProduct(ctx, { name: "Oil" });
    await expect(
      updateProduct(ctx, productId, { name: "X", imageDataUrl: notAPicture }),
    ).rejects.toThrow("Choose a PNG, JPEG or WebP picture.");
    storageFails = true;
    await expect(
      updateProduct(ctx, productId, { name: "X", imageDataUrl: png }),
    ).rejects.toThrow("The picture could not be saved.");
    const saved = (await getProducts(ctx)).find((p) => p.id === productId);
    expect(saved).toMatchObject({ name: "Oil", imageUrl: null });
  });

  test("reads removing apart from leaving alone, and refuses the rest", () => {
    const parse = (imageDataUrl?: unknown) =>
      salesActions.createProduct?.args.safeParse([
        { name: "Tea", imageDataUrl },
      ]);
    expect(parse()?.data?.[0].imageDataUrl).toBeUndefined();
    expect(parse(null)?.data?.[0].imageDataUrl).toBeNull();
    expect(parse(png)?.success).toBe(true);
    for (const wrong of [
      "https://example.com/tea.png",
      "data:image/svg+xml;base64,AAAA",
      `data:image/png;base64,${"A".repeat(800_000)}`,
    ]) {
      expect(parse(wrong)?.success).toBe(false);
    }
  });
});
