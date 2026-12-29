import type { ProductInput } from "@converra/shared";
import { decodeImageDataUrl } from "../../lib/image-data-url.js";
import { createLogger, formatError } from "../../lib/logger.js";
import { sniffMediaType } from "../../lib/media-sniff.js";
import {
  deleteMedia,
  getPresignedUrl,
  readMediaObject,
  uploadMedia,
} from "../../lib/storage.js";
import {
  likeTerm,
  num,
  type SalesContext,
  SalesError,
  text,
} from "./context.js";

const logger = createLogger("SalesProducts");

/** A short-lived link. A list must load even when storage does not answer. */
const imageUrl = (key: string | null) =>
  key ? getPresignedUrl(key).catch(() => null) : null;

/** The picture itself, to send in a chat. */
export async function readProductPicture(
  ctx: Pick<SalesContext, "db">,
  id: string,
) {
  const product = await ctx.db
    .selectFrom("salesProducts")
    .select("imageKey")
    .where("id", "=", id)
    .executeTakeFirst();
  if (!product?.imageKey) {
    throw new SalesError("This product has no picture any more.", 404);
  }
  try {
    const data = await readMediaObject(product.imageKey);
    const mimeType = sniffMediaType(data)?.mimeType;
    if (!mimeType) throw new Error("The stored picture is unreadable");
    return { data, mimeType };
  } catch (error) {
    logger.error({ err: formatError(error) }, "Product picture read failed");
    throw new SalesError("The picture could not be loaded. Try again.", 503);
  }
}

/** The same for a member's browser, which shows it before it is sent. */
export async function getProductPicture(
  ctx: Pick<SalesContext, "db">,
  id: string,
) {
  const { data, mimeType } = await readProductPicture(ctx, id);
  return { dataUrl: `data:${mimeType};base64,${data.toString("base64")}` };
}

/** The key of the new picture, null to remove it, undefined to keep it. */
async function storeImage(
  ctx: SalesContext,
  dataUrl: ProductInput["imageDataUrl"],
) {
  if (!dataUrl) return dataUrl;
  const image = decodeImageDataUrl(dataUrl);
  if (!image) throw new SalesError("Choose a PNG, JPEG or WebP picture.");
  try {
    const { key } = await uploadMedia(
      image.data,
      image.mimeType,
      ctx.companyId,
      `product.${image.extension}`,
    );
    return key;
  } catch (error) {
    logger.error({ err: formatError(error) }, "Product picture upload failed");
    throw new SalesError(
      "The picture could not be saved. Try again, or save without it.",
      503,
    );
  }
}

/** A picture nobody uses any more. Leaving one behind harms nothing. */
const dropImages = (keys: (string | null | undefined)[]) =>
  Promise.all(
    keys.map((key) => key && deleteMedia(key).catch(() => undefined)),
  );

export async function getProducts(
  ctx: Pick<SalesContext, "db">,
  params: { q?: string; isActive?: boolean } = {},
) {
  let query = ctx.db.selectFrom("salesProducts as p");
  if (params.isActive !== undefined) {
    query = query.where("p.isActive", "=", params.isActive);
  }
  if (params.q?.trim()) {
    const term = likeTerm(params.q.trim());
    query = query.where((eb) =>
      eb.or([eb("p.name", "ilike", term), eb("p.sku", "ilike", term)]),
    );
  }
  const products = await query
    .selectAll("p")
    .select((eb) =>
      eb
        .selectFrom("salesOrderItems as i")
        .select((s) => s.fn.countAll<string>().as("count"))
        .whereRef("i.productId", "=", "p.id")
        .as("orderItemCount"),
    )
    .orderBy("p.name")
    .execute();
  const imageUrls = await Promise.all(
    products.map((p) => imageUrl(p.imageKey)),
  );
  return products.map((p, index) => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    unit: p.unit,
    priceBdt: num(p.priceBdt),
    category: p.category,
    options: p.options,
    wholesalePriceBdt: num(p.wholesalePriceBdt),
    wholesaleMinQty: num(p.wholesaleMinQty),
    isAvailable: p.isAvailable,
    stockQty: num(p.stockQty),
    lowStockQty: num(p.lowStockQty),
    imageUrl: imageUrls[index] ?? null,
    isActive: p.isActive,
    orderItemCount: Number(p.orderItemCount ?? 0),
    createdAt: p.createdAt.toISOString(),
  }));
}

const productValues = (data: ProductInput) => ({
  name: data.name.trim(),
  sku: text(data.sku),
  unit: text(data.unit),
  priceBdt: data.priceBdt ?? null,
  category: text(data.category),
  options: JSON.stringify(data.options ?? []),
  wholesalePriceBdt: data.wholesalePriceBdt ?? null,
  wholesaleMinQty: data.wholesaleMinQty ?? null,
});

export async function createProduct(ctx: SalesContext, data: ProductInput) {
  const imageKey = await storeImage(ctx, data.imageDataUrl);
  try {
    const { id } = await ctx.db
      .insertInto("salesProducts")
      .values({ ...productValues(data), imageKey: imageKey ?? null })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { success: true, productId: id };
  } catch (error) {
    await dropImages([imageKey]);
    throw error;
  }
}

async function change(
  ctx: SalesContext,
  id: string,
  values: Partial<ReturnType<typeof productValues>> & {
    isActive?: boolean;
    isAvailable?: boolean;
  },
) {
  const result = await ctx.db
    .updateTable("salesProducts")
    .set({ ...values, updatedAt: new Date() })
    .where("id", "=", id)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) {
    throw new SalesError("Product not found.", 404);
  }
  return { success: true };
}

export async function updateProduct(
  ctx: SalesContext,
  id: string,
  data: ProductInput,
) {
  const imageKey = await storeImage(ctx, data.imageDataUrl);
  if (imageKey === undefined) return change(ctx, id, productValues(data));
  try {
    const former = await ctx.db.transaction().execute(async (trx) => {
      // Locked, so two saves at once each drop the picture they replaced.
      const product = await trx
        .selectFrom("salesProducts")
        .select("imageKey")
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!product) throw new SalesError("Product not found.", 404);
      await trx
        .updateTable("salesProducts")
        .set({ ...productValues(data), imageKey, updatedAt: new Date() })
        .where("id", "=", id)
        .execute();
      return product.imageKey;
    });
    await dropImages([former]);
    return { success: true };
  } catch (error) {
    await dropImages([imageKey]);
    throw error;
  }
}
export const archiveProduct = (ctx: SalesContext, id: string) =>
  change(ctx, id, { isActive: false });
export const restoreProduct = (ctx: SalesContext, id: string) =>
  change(ctx, id, { isActive: true });

/** Sold out for now, or back again. */
export const setProductAvailable = (
  ctx: SalesContext,
  id: string,
  isAvailable: boolean,
) => change(ctx, id, { isAvailable });

/** Products on past orders stay, so old invoices keep their lines. */
export async function bulkDeleteProducts(ctx: SalesContext, ids: string[]) {
  const used = await ctx.db
    .selectFrom("salesProducts as p")
    .select("p.name")
    .where("p.id", "in", ids)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("salesOrderItems as i")
          .select("i.id")
          .whereRef("i.productId", "=", "p.id"),
      ),
    )
    .execute();
  if (used.length > 0) {
    const names = used
      .slice(0, 3)
      .map((p) => p.name)
      .join(", ");
    const more = used.length > 3 ? ` and ${used.length - 3} more` : "";
    throw new SalesError(
      `Cannot delete ${names}${more}: past orders use ${used.length === 1 ? "it" : "them"}. Archive instead.`,
      409,
      { canArchive: true },
    );
  }
  const deleted = await ctx.db
    .deleteFrom("salesProducts")
    .where("id", "in", ids)
    .returning("imageKey")
    .execute();
  if (deleted.length === 0) throw new SalesError("Product not found.", 404);
  await dropImages(deleted.map((p) => p.imageKey));
  return { success: true, count: deleted.length };
}
