import {
  type AutocompleteSuggestion,
  extractDistrictFromText,
  getDistrictCoordinates,
  type RestaurantProspect,
  type RouteResult,
} from "@converra/shared";
import { ordersOf } from "./sales-reads";
import { db } from "./store";

/** The areas the sample customers are in, each at the middle of its pins. */
const areas = () => {
  const pins = new Map<string, { lat: number; lng: number; count: number }>();
  for (const { area, latitude, longitude } of db.sales.businesses) {
    if (!area || latitude === null || longitude === null) continue;
    const pin = pins.get(area) ?? { lat: 0, lng: 0, count: 0 };
    pin.lat += latitude;
    pin.lng += longitude;
    pin.count++;
    pins.set(area, pin);
  }
  return [...pins].map(([area, { lat, lng, count }]) => ({
    area,
    latitude: lat / count,
    longitude: lng / count,
  }));
};

/** The same text always lands on the same spot, near but not on the centre. */
function spread(text: string) {
  let hash = 0;
  for (const letter of text) hash = (hash * 31 + letter.charCodeAt(0)) | 0;
  return [((hash & 255) - 128) / 25_000, (((hash >> 8) & 255) - 128) / 25_000];
}

/** Without a map service, an address is found by its area or district. */
export function locate(address: string | null | undefined) {
  if (!address) return null;
  const lower = address.toLowerCase();
  const area = areas().find((a) => lower.includes(a.area.toLowerCase()));
  const district = area ? "Dhaka" : extractDistrictFromText(address);
  const middle = getDistrictCoordinates(district);
  if (!area && !middle) return null;
  const [dLat, dLng] = spread(lower);
  return {
    area: area?.area ?? null,
    district,
    latitude: (area?.latitude ?? middle?.lat ?? 0) + dLat,
    longitude: (area?.longitude ?? middle?.lng ?? 0) + dLng,
  };
}

export function suggestAddresses(query: string): AutocompleteSuggestion[] {
  const typed = query.trim();
  if (typed.length < 2) return [];
  const exact = locate(typed);
  const words = typed.toLowerCase().split(/[\s,]+/);
  const starting = areas().filter(({ area }) =>
    words.some((w) => w.length > 1 && area.toLowerCase().startsWith(w)),
  );
  return [
    ...(exact
      ? [
          {
            formatted: typed,
            area: exact.area ?? "",
            district: exact.district ?? "",
            latitude: exact.latitude,
            longitude: exact.longitude,
          },
        ]
      : []),
    ...starting.map(({ area, latitude, longitude }) => ({
      formatted: `${area}, Dhaka, Bangladesh`,
      area,
      district: "Dhaka",
      latitude,
      longitude,
    })),
  ].map((place, i) => ({
    ...place,
    placeId: `demo-${i}-${place.formatted}`,
    provider: "GEOAPIFY" as const,
  }));
}

const LEADS = [
  ["Lake View Kitchen", "Restaurant"],
  ["Shapla Sweets", "Cafe"],
  ["Corner Biryani House", "Restaurant"],
  ["Rongdhanu Cafe", "Cafe"],
  ["Green Leaf Guest House", "Hotel"],
  ["Golden Spoon", "Restaurant"],
  ["Nodi Fast Food", "Fast Food"],
  ["Jui Beauty Parlour", "Beauty Parlour"],
  ["Purbasha Hotel", "Hotel"],
  ["Tea Garden Corner", "Cafe"],
  ["Bondhu Grill", "Fast Food"],
  ["Old Town Kacchi", "Restaurant"],
];

/** Made-up places around the point, for the map's search for new customers. */
export function findProspects(lat: number, lon: number, radius = 3000) {
  return LEADS.map(([name, category], i): RestaurantProspect => {
    const client = db.sales.businesses.find((b) => b.name === name);
    const angle = i * 2.4;
    const far = (radius / 111_000) * Math.sqrt((i + 1) / LEADS.length) * 0.9;
    const orders = client ? ordersOf(client.id) : [];
    const open = orders.filter((o) => o.status === "PENDING").length;
    return {
      id: `lead-${i}`,
      name,
      category,
      address: client?.address ?? `House ${i * 7 + 3}, Dhaka, Bangladesh`,
      latitude: client?.latitude ?? lat + Math.sin(angle) * far,
      longitude: client?.longitude ?? lon + Math.cos(angle) * far,
      isClient: Boolean(client),
      isArchived: client ? !client.isActive : false,
      clientBusinessId: client?.id,
      orderCount: orders.length,
      openOrderCount: open,
      markerColor: !client
        ? "red"
        : !client.isActive
          ? "gray"
          : open > 0
            ? "yellow"
            : "green",
    };
  });
}

/** A straight line, with the distance roads usually add. */
export function estimateRoute(from: {
  originLat: number;
  originLon: number;
  destLat: number;
  destLon: number;
}): RouteResult {
  const { originLat, originLon, destLat, destLon } = from;
  const x =
    (destLon - originLon) * Math.cos(((originLat + destLat) * Math.PI) / 360);
  const km = Math.hypot(x, destLat - originLat) * 111.2 * 1.3;
  return {
    success: true,
    distanceKm: Math.round(km * 10) / 10,
    durationMin: Math.max(1, Math.round((km / 18) * 60)),
    geojson: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: [
              [originLon, originLat],
              [destLon, destLat],
            ],
          },
        },
      ],
    },
  };
}
