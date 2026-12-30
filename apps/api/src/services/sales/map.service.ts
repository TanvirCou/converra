import {
  extractDistrictFromText,
  type MapBusiness,
  type MapFilterParams,
  type ProspectInput,
  type RestaurantProspect,
  type RouteResult,
} from "@converra/shared";
import {
  filterBusinesses,
  findBusinessMatch,
  restoredMessage,
} from "./businesses.service.js";
import { writtenAddress } from "./business-address.js";
import {
  num,
  reserveQuota,
  type SalesContext,
  SalesError,
  text,
} from "./context.js";
import { fetchProvider, type ProviderJson } from "./geocoding.js";
import { getGeocodingKeys } from "./map-settings.service.js";
import { distanceKm, sameShopName } from "./place-matching.js";
import { listStages, stageOf } from "./stages.service.js";

export async function getMapBusinesses(
  ctx: SalesContext,
  params: MapFilterParams = {},
) {
  const rows = await filterBusinesses(ctx.db, { ...params, isActive: true })
    .selectAll("b")
    .select((eb) =>
      eb
        .selectFrom("salesOrders as o")
        .select((s) => s.fn.countAll<string>().as("count"))
        .whereRef("o.businessId", "=", "b.id")
        .as("orderCount"),
    )
    .orderBy("b.name")
    .execute();
  const [stages, open] = await Promise.all([
    listStages(ctx.db),
    ctx.db
      .selectFrom("salesOrders")
      .select(["businessId", "stageId", "status"])
      .where("status", "=", "PENDING")
      .orderBy("createdAt", "desc")
      .execute(),
  ]);
  const openByBusiness = Map.groupBy(open, (order) => order.businessId);

  const businesses = rows.map((b): MapBusiness => {
    const pins = {
      custom: [num(b.customLatitude), num(b.customLongitude)],
      google: [num(b.googleLatitude), num(b.googleLongitude)],
      osm: [num(b.osmLatitude), num(b.osmLongitude)],
      base: [num(b.latitude), num(b.longitude)],
    } as const;
    // A hand-placed pin always wins; then the engine's own coordinates.
    const order =
      params.engine === "GOOGLE"
        ? (["custom", "google", "base", "osm"] as const)
        : params.engine === "GEOAPIFY"
          ? (["custom", "osm", "base", "google"] as const)
          : (["custom", "google", "osm", "base"] as const);
    const pin = order
      .map((name) => pins[name])
      .find(([lat, lng]) => lat !== null && lng !== null);
    const openOrders = openByBusiness.get(b.id) ?? [];
    return {
      id: b.id,
      name: b.name,
      category: b.category,
      area: b.area,
      district: b.district,
      address: writtenAddress(b),
      phoneRaw: b.phoneRaw,
      latitude: pin?.[0] ?? null,
      longitude: pin?.[1] ?? null,
      osmLatitude: pins.osm[0],
      osmLongitude: pins.osm[1],
      googleLatitude: pins.google[0],
      googleLongitude: pins.google[1],
      customLatitude: pins.custom[0],
      customLongitude: pins.custom[1],
      coordinateSource: b.coordinateSource,
      isLocated: Boolean(pin),
      orderCount: Number(b.orderCount ?? 0),
      openOrderCount: openOrders.length,
      openOrderStage: openOrders[0]
        ? (stageOf(stages, openOrders[0])?.name ?? null)
        : null,
      // A client is green, or yellow while an order is open. Red marks leads.
      markerColor: openOrders.length > 0 ? "yellow" : "green",
    };
  });
  const locatedBusinesses = businesses.filter((b) => b.isLocated);
  const unlocatedBusinesses = businesses.filter((b) => !b.isLocated);
  return {
    businesses,
    locatedBusinesses,
    unlocatedBusinesses,
    totalCount: businesses.length,
    locatedCount: locatedBusinesses.length,
    unlocatedCount: unlocatedBusinesses.length,
    greenCount: businesses.filter((b) => b.markerColor === "green").length,
    yellowCount: businesses.filter((b) => b.markerColor === "yellow").length,
  };
}

async function readClients(ctx: SalesContext) {
  const rows = await ctx.db
    .selectFrom("salesBusinesses as b")
    .select((eb) => [
      "b.id",
      "b.name",
      "b.latitude",
      "b.longitude",
      "b.isActive",
      "b.category",
      "b.address",
      "b.area",
      "b.district",
      "b.coordinateSource",
      eb
        .selectFrom("salesOrders as o")
        .select((s) => s.fn.countAll<string>().as("count"))
        .whereRef("o.businessId", "=", "b.id")
        .as("orderCount"),
      eb
        .selectFrom("salesOrders as o")
        .select((s) => s.fn.countAll<string>().as("count"))
        .whereRef("o.businessId", "=", "b.id")
        .where("o.status", "=", "PENDING")
        .as("openOrderCount"),
    ])
    .execute();
  return rows.map((row) => ({
    ...row,
    address: writtenAddress(row),
    latitude: num(row.latitude),
    longitude: num(row.longitude),
  }));
}
type Client = Awaited<ReturnType<typeof readClients>>[number];

// Client pins can be off by a few streets, so allow more distance for identical names.
const SAME_NAME_KM = 3;
const SIMILAR_NAME_KM = 0.3;
const matchClient = (
  clients: Client[],
  name: string,
  lat: number,
  lon: number,
) =>
  // Being close is not enough, as shops share buildings, and a name alone is not
  // enough either, as chains have many branches.
  clients.find((c) => {
    const hasExactName = c.name.trim().toLowerCase() === name.toLowerCase();
    if (c.latitude === null || c.longitude === null) return hasExactName;
    const km = distanceKm(
      { latitude: lat, longitude: lon },
      { latitude: c.latitude, longitude: c.longitude },
    );
    return (
      km < (hasExactName ? SAME_NAME_KM : SIMILAR_NAME_KM) &&
      sameShopName(c.name, name)
    );
  });

function categoryLabel(raw: string): string {
  if (/hotel|accommodation|guest_house/.test(raw)) return "Hotel";
  if (/beauty|salon/.test(raw)) return "Beauty Parlour";
  if (raw.includes("fast_food")) return "Fast Food";
  if (raw.includes("cafe")) return "Cafe";
  return "Restaurant";
}

function toProspect(
  place: { id?: string; name: string; category: string; address: string },
  lat: number,
  lon: number,
  clients: Client[],
): RestaurantProspect {
  const client = matchClient(clients, place.name, lat, lon);
  const openOrderCount = Number(client?.openOrderCount ?? 0);
  return {
    id: place.id || `geo_${lat}_${lon}`,
    name: client?.name || place.name,
    category: client?.category || place.category,
    address: client?.address || place.address,
    latitude: client?.latitude ?? lat,
    longitude: client?.longitude ?? lon,
    isClient: Boolean(client),
    isArchived: client ? !client.isActive : false,
    clientBusinessId: client?.id,
    orderCount: Number(client?.orderCount ?? 0),
    openOrderCount,
    markerColor: !client
      ? "red"
      : !client.isActive
        ? "gray"
        : openOrderCount > 0
          ? "yellow"
          : "green",
  };
}

const PROSPECT_CATEGORIES = [
  "catering.restaurant",
  "catering.cafe",
  "catering.fast_food",
  "accommodation.hotel",
  "accommodation.guest_house",
  "service.beauty",
];

export async function fetchLiveRestaurantProspects(
  ctx: SalesContext,
  params: { lat: number; lon: number; radiusMeters?: number },
): Promise<{ prospects: RestaurantProspect[]; total: number; error?: string }> {
  const { geoapify } = await getGeocodingKeys(ctx);
  if (!geoapify) {
    return {
      prospects: [],
      total: 0,
      error: "Geoapify API key not configured.",
    };
  }
  const circle = `${params.lon},${params.lat}`;
  try {
    const [{ data }, clients] = await Promise.all([
      fetchProvider(
        `https://api.geoapify.com/v2/places?categories=${PROSPECT_CATEGORIES.join(",")}&conditions=named&filter=circle:${circle},${params.radiusMeters ?? 3000}&bias=proximity:${circle}&limit=150&apiKey=${encodeURIComponent(geoapify)}`,
      ),
      readClients(ctx),
    ]);
    const features: ProviderJson[] = data?.features ?? [];
    // Places without a name cannot be told apart or contacted.
    const named = features.filter((f) => f.properties.name?.trim());
    const prospects = named.map((feature) => {
      const p = feature.properties;
      const categories: string[] = p.categories ?? [];
      const category = categoryLabel(
        categories.find((c) =>
          /^(catering|accommodation)\.|^service\.beauty/.test(c),
        ) ?? "",
      );
      return toProspect(
        {
          id: p.place_id,
          name: p.name.trim(),
          category,
          address: p.formatted || p.street || "Bangladesh",
        },
        p.lat,
        p.lon,
        clients,
      );
    });
    return { prospects, total: prospects.length };
  } catch {
    return { prospects: [], total: 0, error: "Geoapify did not answer." };
  }
}

/** Places across Bangladesh by name, such as every branch of a chain. */
export async function searchLivePlacesAcrossBD(
  ctx: SalesContext,
  query: string,
): Promise<RestaurantProspect[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const { geoapify } = await getGeocodingKeys(ctx);
  if (!geoapify) return [];
  try {
    const [{ data }, clients] = await Promise.all([
      fetchProvider(
        `https://api.geoapify.com/v1/geocode/autocomplete?text=${encodeURIComponent(trimmed)}&filter=countrycode:bd&limit=20&apiKey=${encodeURIComponent(geoapify)}`,
      ),
      readClients(ctx),
    ]);
    return ((data?.features ?? []) as ProviderJson[])
      .map((feature) => feature.properties)
      .filter((p) => p?.lat != null && p.lon != null)
      .map((p) =>
        toProspect(
          {
            id: p.place_id,
            name: p.name || p.street || trimmed,
            category: categoryLabel(p.category || p.result_type || ""),
            address: p.formatted || "Bangladesh",
          },
          p.lat,
          p.lon,
          clients,
        ),
      );
  } catch {
    return [];
  }
}

export async function convertProspectToClient(
  ctx: SalesContext,
  prospect: ProspectInput,
) {
  const pin = {
    latitude: prospect.latitude,
    longitude: prospect.longitude,
    osmLatitude: prospect.latitude,
    osmLongitude: prospect.longitude,
  };
  return ctx.db.transaction().execute(async (trx) => {
    const existing = await findBusinessMatch(trx, {
      name: prospect.name,
      externalPlaceId: prospect.externalPlaceId,
    });
    if (existing?.isActive) {
      return { success: true, businessId: existing.id, isExisting: true };
    }
    await reserveQuota(trx, ctx, { businesses: 1 });
    if (existing) {
      await trx
        .updateTable("salesBusinesses")
        .set({
          ...pin,
          isActive: true,
          address: text(prospect.address) ?? existing.address,
          updatedAt: new Date(),
        })
        .where("id", "=", existing.id)
        .execute();
      return {
        success: true,
        businessId: existing.id,
        restored: true,
        message: restoredMessage(existing.name),
      };
    }
    const { id } = await trx
      .insertInto("salesBusinesses")
      .values({
        ...pin,
        name: prospect.name.trim(),
        address: text(prospect.address),
        category: text(prospect.category) ?? "Restaurant",
        area: text(prospect.area),
        district:
          text(prospect.district) ?? extractDistrictFromText(prospect.address),
        coordinateSource: "geoapify_poi",
        placeProvider: "geoapify",
        externalPlaceId: prospect.externalPlaceId ?? null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { success: true, businessId: id };
  });
}

export async function calculateGeoapifyRoute(
  ctx: SalesContext,
  params: {
    originLat: number;
    originLon: number;
    destLat: number;
    destLon: number;
    mode?: "drive" | "motorcycle" | "walk" | "bicycle";
  },
): Promise<RouteResult> {
  const { geoapify } = await getGeocodingKeys(ctx);
  if (!geoapify) throw new SalesError("Geoapify API key not configured.");
  const { data } = await fetchProvider(
    `https://api.geoapify.com/v1/routing?waypoints=${params.originLat},${params.originLon}|${params.destLat},${params.destLon}&mode=${params.mode ?? "drive"}&traffic=approximated&apiKey=${encodeURIComponent(geoapify)}`,
  ).catch(() => {
    throw new SalesError("The route service did not answer.", 503);
  });
  const route = data?.features?.[0];
  if (!route) throw new SalesError("No road route was found.", 404);
  return {
    success: true,
    distanceKm: Math.round((route.properties?.distance ?? 0) / 100) / 10,
    durationMin: Math.max(1, Math.round((route.properties?.time ?? 0) / 60)),
    geojson: route,
  };
}
