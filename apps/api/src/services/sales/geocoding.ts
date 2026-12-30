import {
  extractDistrictFromText,
  getDistrictCoordinates,
  type GeocodeEngine,
  type GeocodeProviderUsed,
} from "@converra/shared";
import { createLogger, formatError } from "../../lib/logger.js";
import {
  distanceKm,
  findNamedSpot,
  isDistrictTown,
  type ParsedLocation,
  type PlaceCandidate,
  parseLocation,
  pickBestCandidate,
  type ScoredCandidate,
  significantTokens,
} from "./place-matching.js";

const logger = createLogger("SalesGeocoding");

/** Keys of the workspace, or the platform's when it has none. */
export interface GeocodingKeys {
  google: string;
  geoapify: string;
}

const MAP_TIMEOUT_MS = 8_000;

/** Provider JSON is loosely typed; every read below is guarded. */
// biome-ignore lint/suspicious/noExplicitAny: third-party response
export type ProviderJson = any;

export async function fetchProvider(
  url: string,
): Promise<{ ok: boolean; status: number; data: ProviderJson }> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(MAP_TIMEOUT_MS),
  });
  return {
    ok: response.ok,
    status: response.status,
    data: await response.json().catch(() => null),
  };
}

export interface GeocodeResult {
  success: boolean;
  placeId?: string;
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
  confidence?: number;
  provider?: "GEOAPIFY" | "GOOGLE";
  error?: string;
  /** The provider refused or did not answer, so this says nothing about the address. */
  isUnavailable?: boolean;
}

export interface DualGeocodeResult {
  osm?: GeocodeResult;
  google?: GeocodeResult;
  primaryLatitude: number | null;
  primaryLongitude: number | null;
  primaryPlaceId?: string | null;
  primaryFormattedAddress?: string | null;
  providerUsed: GeocodeProviderUsed;
}

const MAX_QUERIES = 5;
/** Good enough to stop searching: a street, suburb or landmark that matches the address. */
const STRONG_SCORE = 54;

// ── Request pacing & cache ────────────────────────────────────────────────────
// Geoapify allows 5 requests per second. Being throttled used to drop the precise search
// silently and leave only the vague one, which is how pins ended up in the wrong place.
const GEOAPIFY_SPACING_MS = 210;
const CACHE_LIMIT = 2000;
// Per key: a workspace spends its own quota and is never slowed by another one.
const geoapifyCache = new Map<string, PlaceCandidate[]>();
const nextGeoapifySlot = new Map<string, number>();

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function searchGeoapify(
  query: string,
  apiKey: string,
): Promise<PlaceCandidate[]> {
  const cacheKey = `${apiKey}\n${query.toLowerCase()}`;
  const cached = geoapifyCache.get(cacheKey);
  if (cached) return cached;

  const url = `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(
    query,
  )}&filter=countrycode:bd&lang=en&limit=10&apiKey=${encodeURIComponent(apiKey)}`;

  for (let attempt = 0; ; attempt++) {
    const slot = Math.max(Date.now(), nextGeoapifySlot.get(apiKey) ?? 0);
    nextGeoapifySlot.set(apiKey, slot + GEOAPIFY_SPACING_MS);
    await wait(Math.max(0, slot - Date.now()));

    const res = await fetchProvider(url);
    if (res.status === 429 && attempt < 3) {
      await wait(1000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`Geoapify responded with HTTP ${res.status}.`);

    const candidates: PlaceCandidate[] = (res.data?.features || [])
      .map(fromGeoapify)
      .filter((c: PlaceCandidate | null): c is PlaceCandidate => c !== null);
    if (geoapifyCache.size >= CACHE_LIMIT) geoapifyCache.clear();
    geoapifyCache.set(cacheKey, candidates);
    return candidates;
  }
}

function fromGeoapify(feature: ProviderJson): PlaceCandidate | null {
  const p = feature?.properties || {};
  const [lon, lat] = feature?.geometry?.coordinates || [p.lon, p.lat];
  if (lat == null || lon == null) return null;

  const kinds: Record<string, PlaceCandidate["kind"]> = {
    amenity: "poi",
    building: "building",
    street: "street",
    suburb: "suburb",
    district: "suburb",
    postcode: "city",
    city: "city",
    county: "county",
  };
  return {
    latitude: Number(lat),
    longitude: Number(lon),
    placeId: p.place_id,
    formatted: p.formatted || "",
    name: p.name || "",
    street: p.street || "",
    areas: [
      p.quarter,
      p.neighbourhood,
      p.suburb,
      p.district,
      p.village,
      p.city,
      p.county,
    ].filter(Boolean),
    districtHints: [p.state_district, p.county, p.city, p.formatted].filter(
      Boolean,
    ),
    postcode: p.postcode ? String(p.postcode) : undefined,
    kind: kinds[p.result_type] || "region",
  };
}

/** Searches from the full address down to its single areas. */
function buildQueries(location: ParsedLocation): string[] {
  const { district, segments, text } = location;
  const suffix = district || "Bangladesh";
  const queries = [extractDistrictFromText(text) ? text : `${text}, ${suffix}`];

  // The areas closest to the district name are the ones map data knows best.
  const vague = (s: string) =>
    /\b(?:near|opp|opposite|beside|behind|front|floor)\b/i.test(s);
  const ordered = [...segments].reverse();
  for (const segment of [
    ...ordered.filter((s) => !vague(s)),
    ...ordered.filter(vague),
  ]) {
    const tokens = significantTokens(segment);
    if (tokens.length <= 3) {
      const numbered = tokens.map((t) => {
        const n = location.areaNumbers.get(t);
        return n ? `${t} ${n}` : t;
      });
      queries.push(`${numbered.join(" ")}, ${suffix}`);
    } else {
      queries.push(
        `${tokens[tokens.length - 1]}, ${suffix}`,
        `${tokens[0]}, ${suffix}`,
      );
    }
  }
  const unique = [...new Set(queries)].slice(0, MAX_QUERIES - 1);
  if (location.postcode) unique.splice(3, 1, `${location.postcode}, ${suffix}`);
  return unique;
}

function districtCenter(
  location: ParsedLocation,
  provider: GeocodeResult["provider"],
): GeocodeResult | null {
  const center = getDistrictCoordinates(location.district);
  if (!center) return null;
  return {
    success: true,
    latitude: center.lat,
    longitude: center.lng,
    formattedAddress: `${location.district}, Bangladesh`,
    confidence: 0.5,
    provider,
  };
}

/** The centre of the area the address names, when no street or shop was found in it. */
function namedAreaCenter(location: ParsedLocation): GeocodeResult | null {
  const [smallest, ...others] = [...location.knownAreas].sort(
    (a, b) => a.km - b.km,
  );
  // Two areas far apart: we do not know which one is meant.
  if (
    !smallest ||
    others.some((o) => distanceKm(smallest, o) > smallest.km + o.km)
  ) {
    return null;
  }
  return {
    success: true,
    latitude: smallest.latitude,
    longitude: smallest.longitude,
    formattedAddress: `${smallest.name}, ${smallest.district}, Bangladesh`,
    confidence: 0.6,
    provider: "GEOAPIFY",
  };
}

function toResult(
  best: ScoredCandidate,
  provider: GeocodeResult["provider"],
): GeocodeResult {
  const { name, formatted, kind } = best.candidate;
  const isUnnamedArea =
    kind === "suburb" &&
    name &&
    !formatted.toLowerCase().includes(name.toLowerCase());
  return {
    success: true,
    placeId: best.candidate.placeId,
    latitude: best.candidate.latitude,
    longitude: best.candidate.longitude,
    formattedAddress: isUnnamedArea ? `${name}, ${formatted}` : formatted,
    confidence: best.confidence,
    provider,
  };
}

// ── 1. Geoapify (OpenStreetMap) Geocoder ──────────────────────────────────────
export async function geocodeGeoapify(
  apiKey: string,
  businessName: string,
  location: string,
  district?: string | null,
): Promise<GeocodeResult> {
  if (!apiKey) {
    return {
      success: false,
      error: "Geoapify API key is not configured.",
      provider: "GEOAPIFY",
    };
  }

  const parsed = parseLocation(location, district);
  const townCenter = isDistrictTown(parsed)
    ? districtCenter(parsed, "GEOAPIFY")
    : null;
  if (parsed.tokens.length === 0 && !parsed.postcode) {
    if (townCenter) return townCenter;
    return {
      success: false,
      error: "The address does not name an area.",
      provider: "GEOAPIFY",
    };
  }

  const candidates: PlaceCandidate[] = [];
  let best: ScoredCandidate | null = null;
  let requestError: string | null = null;

  const search = async (query: string) => {
    try {
      candidates.push(...(await searchGeoapify(query, apiKey)));
      best = pickBestCandidate(candidates, parsed, businessName);
    } catch (err) {
      logger.warn({ err: formatError(err) }, "Geoapify geocoding failed");
      requestError = "Geoapify did not answer.";
    }
  };

  for (const query of buildQueries(parsed)) {
    await search(query);
    if (((best as ScoredCandidate | null)?.score ?? 0) >= STRONG_SCORE) break;
  }

  // The shop itself may be on the map; it only counts when its address matches too.
  if (best && significantTokens(businessName).length > 0) {
    await search(
      `${businessName}, ${parsed.tokens[parsed.tokens.length - 1]}, ${parsed.district || "Bangladesh"}`,
    );
  }

  if (best) return toResult(best, "GEOAPIFY");
  const areaCenter = namedAreaCenter(parsed);
  if (areaCenter) return areaCenter;
  const spot = findNamedSpot(candidates, parsed);
  if (spot) {
    return {
      success: true,
      latitude: spot.candidate.latitude,
      longitude: spot.candidate.longitude,
      formattedAddress: `${spot.name}, ${parsed.district}, Bangladesh`,
      confidence: 0.6,
      provider: "GEOAPIFY",
    };
  }
  if (townCenter) return townCenter;
  return {
    success: false,
    error: requestError || "No matching location found in Geoapify.",
    provider: "GEOAPIFY",
  };
}

// ── 2. Google Maps Official Geocoder ──────────────────────────────────────────
// A refused key (for example, billing disabled) stays refused: do not ask again for every row.
const googleDenied = new Map<string, { until: number; error: string }>();

function fromGoogle(result: ProviderJson): PlaceCandidate | null {
  const point = result?.geometry?.location;
  if (point?.lat == null || point?.lng == null) return null;

  const types: string[] = result.types || [];
  const has = (...wanted: string[]) => wanted.some((t) => types.includes(t));
  const kind: PlaceCandidate["kind"] = has("establishment", "point_of_interest")
    ? "poi"
    : has("street_address", "premise", "subpremise", "plus_code")
      ? "building"
      : has("route", "intersection")
        ? "street"
        : has("sublocality", "neighborhood")
          ? "suburb"
          : has("locality", "postal_code")
            ? "city"
            : has("administrative_area_level_3", "administrative_area_level_4")
              ? "county"
              : "region";

  const components: ProviderJson[] = result.address_components || [];
  const part = (type: string) =>
    components
      .filter((c) => c.types?.includes(type))
      .map((c) => c.long_name as string);
  const ownName =
    kind === "poi"
      ? [...part("establishment"), ...part("point_of_interest")][0] || ""
      : "";

  return {
    latitude: Number(point.lat),
    longitude: Number(point.lng),
    placeId: result.place_id,
    formatted: result.formatted_address || "",
    name: ownName,
    street: part("route")[0] || "",
    areas: [
      "neighborhood",
      "sublocality",
      "locality",
      "administrative_area_level_4",
      "administrative_area_level_3",
    ].flatMap(part),
    postcode: part("postal_code")[0],
    districtHints: [
      ...part("administrative_area_level_2"),
      result.formatted_address,
    ].filter(Boolean),
    kind,
  };
}

/** Ask Google itself whether a key works; clears a refusal it gave earlier. */
export async function checkGoogleKey(
  apiKey: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data } = await fetchProvider(
      `https://maps.googleapis.com/maps/api/geocode/json?address=Dhaka&components=country:BD&key=${encodeURIComponent(apiKey)}`,
    );
    if (data?.status === "OK") {
      googleDenied.delete(apiKey);
      return { success: true };
    }
    return { success: false, error: data?.error_message };
  } catch {
    return { success: false };
  }
}

/** Only succeeds with a place Google itself returned, never with a town centre of our own. */
export async function geocodeGoogleMaps(
  apiKey: string,
  businessName: string,
  location: string,
  district?: string | null,
): Promise<GeocodeResult> {
  if (!apiKey) {
    return {
      success: false,
      error: "Google Maps API key is not configured.",
      provider: "GOOGLE",
      isUnavailable: true,
    };
  }
  const denied = googleDenied.get(apiKey);
  if (denied && denied.until > Date.now()) {
    return {
      success: false,
      error: denied.error,
      provider: "GOOGLE",
      isUnavailable: true,
    };
  }

  const parsed = parseLocation(location, district);
  if (parsed.tokens.length === 0 && !parsed.postcode) {
    return {
      success: false,
      error: "The address does not name an area.",
      provider: "GOOGLE",
    };
  }

  const [fullAddress, ...areas] = buildQueries(parsed);
  const queries = [
    ...(businessName.trim() ? [`${businessName.trim()}, ${fullAddress}`] : []),
    fullAddress,
    ...areas,
  ];

  const candidates: PlaceCandidate[] = [];
  let best: ScoredCandidate | null = null;
  let hasAnswered = false;
  for (const query of queries) {
    try {
      const res = await fetchProvider(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
          query,
        )}&components=country:BD&language=en&key=${encodeURIComponent(apiKey)}`,
      );
      if (!res.ok) continue;

      const data = res.data ?? {};
      if (data.status === "REQUEST_DENIED") {
        const error =
          data.error_message ||
          "Google Maps API request was denied. Ensure billing is enabled.";
        logger.warn({ reason: error }, "Google geocoding denied");
        googleDenied.set(apiKey, { until: Date.now() + 10 * 60 * 1000, error });
        return {
          success: false,
          error,
          provider: "GOOGLE",
          isUnavailable: true,
        };
      }
      if (
        data.status === "OVER_QUERY_LIMIT" ||
        data.status === "OVER_DAILY_LIMIT"
      ) {
        return {
          success: false,
          error: "Google Maps quota or rate limit exceeded.",
          provider: "GOOGLE",
          isUnavailable: true,
        };
      }
      if (data.status === "OK" || data.status === "ZERO_RESULTS") {
        hasAnswered = true;
      }
      for (const result of data.results || []) {
        const candidate = fromGoogle(result);
        if (candidate) candidates.push(candidate);
      }
      best = pickBestCandidate(candidates, parsed, businessName);
      if (best && best.score >= STRONG_SCORE) break;
    } catch (err) {
      logger.warn({ err: formatError(err) }, "Google geocoding failed");
    }
  }

  if (best) return toResult(best, "GOOGLE");
  if (!hasAnswered) {
    return {
      success: false,
      error: "Google Maps did not respond.",
      provider: "GOOGLE",
      isUnavailable: true,
    };
  }
  return {
    success: false,
    error: "No matching location found in Google Maps.",
    provider: "GOOGLE",
  };
}

// ── 3. Dual Geocoding Resolver ────────────────────────────────────────────────
export async function resolveDualGeocoding(
  keys: GeocodingKeys,
  businessName: string,
  location: string,
  mode: GeocodeEngine = "BOTH",
  district?: string | null,
): Promise<DualGeocodeResult> {
  let osmResult: GeocodeResult | undefined;
  let googleResult: GeocodeResult | undefined;

  if (mode === "BOTH") {
    const [osmSettled, googleSettled] = await Promise.allSettled([
      geocodeGeoapify(keys.geoapify, businessName, location, district),
      geocodeGoogleMaps(keys.google, businessName, location, district),
    ]);

    if (osmSettled.status === "fulfilled") osmResult = osmSettled.value;
    if (googleSettled.status === "fulfilled")
      googleResult = googleSettled.value;
  } else if (mode === "GOOGLE") {
    googleResult = await geocodeGoogleMaps(
      keys.google,
      businessName,
      location,
      district,
    );
    // If Google succeeds, also copy universal coordinates to OSM to keep both ready
    if (
      googleResult.success &&
      googleResult.latitude != null &&
      googleResult.longitude != null
    ) {
      osmResult = {
        success: true,
        latitude: googleResult.latitude,
        longitude: googleResult.longitude,
        placeId: googleResult.placeId,
        formattedAddress: googleResult.formattedAddress,
        provider: "GEOAPIFY",
        confidence: googleResult.confidence,
      };
    }
  } else if (mode === "GEOAPIFY") {
    osmResult = await geocodeGeoapify(
      keys.geoapify,
      businessName,
      location,
      district,
    );
  }

  // Determine primary coordinates (prefer Google if available and valid, else OSM)
  let primaryLat: number | null = null;
  let primaryLng: number | null = null;
  let primaryPlaceId: string | null = null;
  let primaryFormattedAddress: string | null = null;
  let providerUsed: GeocodeProviderUsed = "NONE";

  if (
    googleResult?.success &&
    googleResult.latitude != null &&
    googleResult.longitude != null
  ) {
    primaryLat = googleResult.latitude;
    primaryLng = googleResult.longitude;
    primaryPlaceId = googleResult.placeId || null;
    primaryFormattedAddress = googleResult.formattedAddress || null;
    providerUsed = osmResult?.success ? "BOTH" : "GOOGLE";
  } else if (
    osmResult?.success &&
    osmResult.latitude != null &&
    osmResult.longitude != null
  ) {
    primaryLat = osmResult.latitude;
    primaryLng = osmResult.longitude;
    primaryPlaceId = osmResult.placeId || null;
    primaryFormattedAddress = osmResult.formattedAddress || null;
    providerUsed = "GEOAPIFY";
  }

  return {
    osm: osmResult,
    google: googleResult,
    primaryLatitude: primaryLat,
    primaryLongitude: primaryLng,
    primaryPlaceId,
    primaryFormattedAddress,
    providerUsed,
  };
}
