import type { ProductInput } from "@converra/shared";
import {
  likeTerm,
  num,
  type SalesContext,
  SalesError,
  text,
} from "./context.js";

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
  return products.map((p) => ({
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
  const { id } = await ctx.db
    .insertInto("salesProducts")
    .values(productValues(data))
    .returning("id")
    .executeTakeFirstOrThrow();
  return { success: true, productId: id };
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

export const updateProduct = (
  ctx: SalesContext,
  id: string,
  data: ProductInput,
) => change(ctx, id, productValues(data));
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
  const result = await ctx.db
    .deleteFrom("salesProducts")
    .where("id", "in", ids)
    .executeTakeFirst();
  if (result.numDeletedRows === 0n) {
    throw new SalesError("Product not found.", 404);
  }
  return { success: true, count: Number(result.numDeletedRows) };
}
