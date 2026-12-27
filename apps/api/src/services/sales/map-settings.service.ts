import type {
  GeospatialSyncStats,
  GooglePinSyncResult,
  MapClientConfig,
  MapEngine,
  MapProviderTestResult,
  MapSettingsDTO,
  MapSettingsInput,
} from "@converra/shared";
import { env } from "../../lib/env.js";
import type { SalesContext, SalesDb } from "./context.js";
import {
  fetchProvider,
  type GeocodingKeys,
  checkGoogleKey,
  geocodeGoogleMaps,
} from "./geocoding.js";
import { openSecret, sealSecret } from "./secrets.js";

const readSettings = (db: SalesDb) =>
  db.selectFrom("salesMapSettings").selectAll().executeTakeFirst();

export async function getGeocodingKeys(
  ctx: Pick<SalesContext, "db" | "companyId">,
): Promise<GeocodingKeys> {
  const settings = await readSettings(ctx.db);
  return {
    google:
      openSecret(
        ctx.companyId,
        "google_server_key",
        settings?.googleServerKey ?? null,
      ) ||
      settings?.googleBrowserKey ||
      env.GOOGLE_MAPS_SERVER_API_KEY,
    geoapify: settings?.geoapifyKey || env.GEOAPIFY_SERVER_API_KEY,
  };
}

export async function getMapClientConfig(
  ctx: SalesContext,
): Promise<MapClientConfig> {
  const settings = await readSettings(ctx.db);
  return {
    defaultEngine: settings?.defaultEngine ?? "geoapify",
    googleBrowserKey:
      settings?.googleBrowserKey || env.GOOGLE_MAPS_BROWSER_API_KEY || null,
    googleMapId: settings?.googleMapId || env.GOOGLE_MAP_ID || null,
    geoapifyKey: settings?.geoapifyKey || env.GEOAPIFY_BROWSER_API_KEY || null,
  };
}

export async function getMapSettings(
  ctx: SalesContext,
): Promise<MapSettingsDTO> {
  const settings = await readSettings(ctx.db);
  return {
    defaultEngine: settings?.defaultEngine ?? "geoapify",
    googleBrowserKey: settings?.googleBrowserKey ?? "",
    googleMapId: settings?.googleMapId ?? "",
    geoapifyKey: settings?.geoapifyKey ?? "",
    hasGoogleServerKey: Boolean(settings?.googleServerKey),
    usesPlatformGoogleKey:
      !settings?.googleBrowserKey && Boolean(env.GOOGLE_MAPS_BROWSER_API_KEY),
    usesPlatformGeoapifyKey:
      !settings?.geoapifyKey && Boolean(env.GEOAPIFY_BROWSER_API_KEY),
  };
}

export async function saveMapSettings(
  ctx: SalesContext,
  input: MapSettingsInput,
) {
  const values = {
    defaultEngine: input.defaultEngine,
    googleBrowserKey: input.googleBrowserKey || null,
    googleMapId: input.googleMapId || null,
    geoapifyKey: input.geoapifyKey || null,
    updatedAt: new Date(),
    ...(input.googleServerKey === undefined
      ? {}
      : {
          googleServerKey: input.googleServerKey
            ? sealSecret(
                ctx.companyId,
                "google_server_key",
                input.googleServerKey,
              )
            : null,
        }),
  };
  await ctx.db
    .insertInto("salesMapSettings")
    .values({ id: 1, ...values })
    .onConflict((oc) => oc.column("id").doUpdateSet(values))
    .execute();
  return { success: true };
}

export async function getGeospatialSyncStats(
  ctx: SalesContext,
): Promise<GeospatialSyncStats> {
  const [counts, keys] = await Promise.all([
    ctx.db
      .selectFrom("salesBusinesses")
      .where("isActive", "=", true)
      .select((eb) => [
        eb.fn.countAll<string>().as("total"),
        eb.fn.count<string>("osmLatitude").as("osm"),
        eb.fn.count<string>("googleLatitude").as("google"),
      ])
      .executeTakeFirstOrThrow(),
    getGeocodingKeys(ctx),
  ]);
  return {
    totalBusinesses: Number(counts.total),
    osmLocatedCount: Number(counts.osm),
    googleLocatedCount: Number(counts.google),
    missingGoogleCount: await countMissingGooglePins(ctx.db),
    googleKeyConfigured: Boolean(keys.google),
    geoapifyKeyConfigured: Boolean(keys.geoapify),
  };
}

export async function testMapProvider(
  ctx: SalesContext,
  provider: MapEngine,
): Promise<MapProviderTestResult> {
  const keys = await getGeocodingKeys(ctx);
  const started = Date.now();
  const done = (success: boolean, message: string, details?: string) => ({
    success,
    latencyMs: Date.now() - started,
    message,
    details,
  });
  if (!keys[provider]) return done(false, "No API key is set for this map.");
  if (provider === "google") {
    const result = await checkGoogleKey(keys.google);
    return result.success
      ? done(true, "Google Map is working.")
      : done(false, result.error ?? "Google Map did not answer.");
  }
  try {
    const response = await fetchProvider(
      `https://api.geoapify.com/v1/geocode/search?text=Dhaka&limit=1&apiKey=${encodeURIComponent(keys.geoapify)}`,
    );
    return response.ok
      ? done(true, "Open Street Map is working.")
      : done(false, `Geoapify refused the key (HTTP ${response.status}).`);
  } catch {
    return done(false, "Geoapify did not answer.");
  }
}

const missingGooglePins = (db: SalesDb) =>
  db
    .selectFrom("salesBusinesses")
    .where("isActive", "=", true)
    .where("googleLatitude", "is", null)
    .where((eb) =>
      eb.or([
        eb("address", "is not", null),
        eb("area", "is not", null),
        eb("osmLatitude", "is not", null),
      ]),
    );

async function countMissingGooglePins(db: SalesDb): Promise<number> {
  const row = await missingGooglePins(db)
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

/**
 * Look up Google pins for a few businesses. The cursor moves past rows that
 * could not be found, so repeating the call always ends.
 */
export async function syncGoogleMapsPinsChunk(
  ctx: SalesContext,
  batchSize = 5,
  cursor?: string,
): Promise<GooglePinSyncResult> {
  const keys = await getGeocodingKeys(ctx);
  if (!keys.google) {
    return {
      success: false,
      processedCount: 0,
      successCount: 0,
      remainingCount: 0,
      completed: true,
      cursor: null,
      error: "No Google Maps API key is set.",
    };
  }
  const candidates = await missingGooglePins(ctx.db)
    .select([
      "id",
      "name",
      "address",
      "area",
      "district",
      "osmLatitude",
      "osmLongitude",
    ])
    .$if(Boolean(cursor), (qb) => qb.where("id", ">", cursor as string))
    .orderBy("id")
    .limit(batchSize)
    .execute();

  let successCount = 0;
  for (const business of candidates) {
    const location = [business.address, business.area, business.district]
      .filter(Boolean)
      .join(", ");
    const found = await geocodeGoogleMaps(keys.google, business.name, location);
    const pin = found.success
      ? {
          googleLatitude: found.latitude,
          googleLongitude: found.longitude,
          googlePlaceId: found.placeId ?? null,
          googleFormattedAddress: found.formattedAddress ?? null,
        }
      : business.osmLatitude && business.osmLongitude
        ? {
            googleLatitude: business.osmLatitude,
            googleLongitude: business.osmLongitude,
            googleFormattedAddress: business.address || location,
          }
        : null;
    if (!pin) continue;
    await ctx.db
      .updateTable("salesBusinesses")
      .set(pin)
      .where("id", "=", business.id)
      .execute();
    successCount++;
  }

  return {
    success: true,
    processedCount: candidates.length,
    successCount,
    remainingCount: await countMissingGooglePins(ctx.db),
    completed: candidates.length < batchSize,
    cursor: candidates.at(-1)?.id ?? null,
  };
}
