/**
 * Copy businesses, products and orders from a GeoSales OS database into one
 * workspace. The GeoSales database is only read. Running it again adds what is
 * new and leaves rows that were already copied alone.
 *
 *   GEOSALES_DATABASE_URL=postgresql://… WORKSPACE_ID=… bun run import:geosales
 *
 * WORKSPACE_ID is the id in the app's address: /w/<id>/…
 */
import { db } from "@converra/database";
import { SQL } from "bun";
import { getSalesDb, normalizePhone } from "../services/sales/context.js";
import { shutdownTenantConnections } from "../services/tenant.service.js";

const CHUNK = 500;

type Row = Record<string, unknown>;
const str = (value: unknown) =>
  value === null || value === undefined ? null : String(value);
const date = (value: unknown) =>
  value ? new Date(value as string | Date) : null;

async function main() {
  const sourceUrl = process.env.GEOSALES_DATABASE_URL;
  const companyId = process.env.WORKSPACE_ID;
  if (!sourceUrl || !companyId) {
    throw new Error("Set GEOSALES_DATABASE_URL and WORKSPACE_ID.");
  }
  const company = await db
    .selectFrom("companies")
    .select(["id", "name"])
    .where("id", "=", companyId)
    .executeTakeFirst();
  if (!company) throw new Error(`No workspace has the id ${companyId}.`);

  // Prisma adds ?schema=public, which PostgreSQL itself does not understand.
  const url = new URL(sourceUrl);
  url.searchParams.delete("schema");
  const source = new SQL(url.toString(), { max: 1 });

  // One snapshot, so items never refer to an order that was read too early.
  const data = await source.begin(
    "ISOLATION LEVEL REPEATABLE READ READ ONLY",
    async (tx) => ({
      businesses: (await tx`SELECT * FROM businesses`) as Row[],
      products: (await tx`SELECT * FROM products`) as Row[],
      orders: (await tx`SELECT * FROM orders ORDER BY created_at, id`) as Row[],
      items: (await tx`SELECT * FROM order_items`) as Row[],
    }),
  );
  await source.close();
  console.log(
    `Found ${data.businesses.length} businesses, ${data.products.length} products, ${data.orders.length} orders.`,
  );

  const totals = new Map<string, number>();
  const items = data.items.filter((item) => {
    const quantity = Number(item.quantity);
    const price = Number(item.unit_price_bdt);
    if (!(quantity > 0) || price < 0) return false;
    const orderId = String(item.order_id);
    totals.set(orderId, (totals.get(orderId) ?? 0) + quantity * price);
    return true;
  });

  const stamps = (row: Row) => ({
    createdAt: date(row.created_at) ?? new Date(),
    updatedAt: date(row.updated_at) ?? new Date(),
  });
  const businesses = data.businesses.map((row) => ({
    id: String(row.id),
    name: str(row.name)?.trim() || "Unnamed business",
    category: str(row.category),
    area: str(row.area),
    district: str(row.district),
    contactName: str(row.contact_name),
    phoneRaw: str(row.phone_raw),
    phoneNormalized:
      normalizePhone(str(row.phone_raw) || str(row.phone_normalized)) || null,
    address: str(row.address),
    latitude: str(row.latitude),
    longitude: str(row.longitude),
    coordinateSource: str(row.coordinate_source),
    placeProvider: str(row.place_provider),
    externalPlaceId: str(row.external_place_id),
    osmLatitude: str(row.osm_latitude),
    osmLongitude: str(row.osm_longitude),
    osmPlaceId: str(row.osm_place_id),
    osmFormattedAddress: str(row.osm_formatted_address),
    googleLatitude: str(row.google_latitude),
    googleLongitude: str(row.google_longitude),
    googlePlaceId: str(row.google_place_id),
    googleFormattedAddress: str(row.google_formatted_address),
    customLatitude: str(row.custom_latitude),
    customLongitude: str(row.custom_longitude),
    isActive: row.is_active !== false,
    ...stamps(row),
  }));
  const products = data.products.map((row) => ({
    id: String(row.id),
    name: str(row.name)?.trim() || "Unnamed product",
    sku: str(row.sku),
    unit: str(row.unit),
    priceBdt: str(row.price_bdt),
    isActive: row.is_active !== false,
    ...stamps(row),
  }));
  // GeoSales allowed a missing source, which Converra records as "manual".
  // Two such orders may share an external id, so the later one gets a suffix.
  const seen = new Set<string>();
  const orders = data.orders.map((row) => {
    const id = String(row.id);
    const source = str(row.source) || "manual";
    let externalOrderId = str(row.external_order_id);
    if (externalOrderId) {
      if (seen.has(`${source}\n${externalOrderId}`)) {
        externalOrderId = `${externalOrderId}#${id.slice(0, 8)}`;
      }
      seen.add(`${source}\n${externalOrderId}`);
    }
    const total = totals.get(id);
    return {
      id,
      businessId: String(row.business_id),
      orderedAt: date(row.ordered_at),
      status: String(row.status) as "PENDING",
      source,
      sourceStatusRaw: str(row.source_status_raw),
      externalOrderId,
      consignmentId: str(row.consignment_id),
      trackingCode: str(row.tracking_code),
      codAmount: str(row.cod_amount),
      totalAmountBdt:
        str(row.total_amount_bdt) ??
        (total === undefined ? null : total.toFixed(2)),
      ...stamps(row),
    };
  });
  const orderItems = items.map((row) => ({
    id: String(row.id),
    orderId: String(row.order_id),
    productId: str(row.product_id),
    sourceProductName: str(row.source_product_name),
    quantity: String(row.quantity),
    unitPriceBdt: String(row.unit_price_bdt),
    createdAt: date(row.created_at) ?? new Date(),
  }));

  const added = await getSalesDb(companyId)
    .transaction()
    .execute(async (trx) => {
      const copy = async (
        table:
          | "salesBusinesses"
          | "salesProducts"
          | "salesOrders"
          | "salesOrderItems",
        rows: Row[],
      ) => {
        let count = 0;
        for (let i = 0; i < rows.length; i += CHUNK) {
          const result = await trx
            .insertInto(table)
            .values(rows.slice(i, i + CHUNK) as never)
            .onConflict((oc) => oc.column("id").doNothing())
            .executeTakeFirst();
          count += Number(result.numInsertedOrUpdatedRows ?? 0);
        }
        return count;
      };
      return {
        businesses: await copy("salesBusinesses", businesses),
        products: await copy("salesProducts", products),
        orders: await copy("salesOrders", orders),
        items: await copy("salesOrderItems", orderItems),
      };
    });

  console.log(
    `Added to "${company.name}": ${added.businesses} businesses, ${added.products} products, ${added.orders} orders, ${added.items} order items.`,
  );
  const invalid = data.items.length - items.length;
  if (invalid > 0) {
    console.log(
      `Skipped ${invalid} order items with a quantity of zero or less, or a negative price.`,
    );
  }
  console.log(
    "Not copied: users and PINs (invite people under Team), and courier and map keys (enter them under Sales > Settings).",
  );
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  await shutdownTenantConnections();
  await db.destroy();
}
process.exit(exitCode);
