import { afterEach, describe, expect, test } from "bun:test";
import { extractDistrictFromText } from "@converra/shared";
import { courierLookupPath } from "./courier.service.js";
import { writtenAddress } from "./business-address.js";
import { geocodeGeoapify, geocodeGoogleMaps } from "./geocoding.js";
import { findMatchingBusiness, sameShopName } from "./place-matching.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers every Geoapify search with these places. */
function answerWith(places: Record<string, unknown>[]) {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(new URL(url).searchParams.get("text") ?? "");
    return Response.json({
      features: places.map((properties) => ({ properties })),
    });
  }) as unknown as typeof fetch;
  return asked;
}

const suburb = (name: string, district: string, lat: number, lon: number) => ({
  result_type: "suburb",
  name,
  suburb: name,
  state_district: `${district} District`,
  formatted: `${name}, ${district}, Bangladesh`,
  lat,
  lon,
});

describe("districts", () => {
  test.each([
    ["House 4, Road 7, Dhanmondi", "Dhaka"],
    ["Comilla Road, Mirpur, Dhaka", "Dhaka"],
    ["Feni, Chittagong", "Feni"],
    ["Tongi, Dhaka", "Gazipur"],
    ["কচুয়া, চাঁদপুর", "Chandpur"],
    ["Cox's Bazar", "Cox's Bazar"],
    ["Dinajpur", "Dinajpur"],
  ])("%s is in %s", (address, district) => {
    expect(extractDistrictFromText(address)).toBe(district);
  });

  test("an address that names none stays unknown", () => {
    expect(extractDistrictFromText("House 4, Road 7")).toBeNull();
  });
});

describe("finding an address", () => {
  test("ignores the same area name in another district", async () => {
    answerWith([
      suburb("Mirpur", "Kushtia", 23.93, 89.0),
      suburb("Mirpur", "Dhaka", 23.8, 90.36),
    ]);
    const found = await geocodeGeoapify("k1", "Shop", "Mirpur, Dhaka");
    expect([found.latitude, found.longitude]).toEqual([23.8, 90.36]);
  });

  test("leaves the pin out when nothing matches", async () => {
    answerWith([suburb("Gulshan", "Dhaka", 23.79, 90.41)]);
    const found = await geocodeGeoapify("k2", "Shop", "Kalabagan, Dhaka");
    expect(found.success).toBe(false);
  });

  test("uses the centre of a known area instead of a place outside it", async () => {
    answerWith([suburb("Gulshan", "Dhaka", 23.79, 90.41)]);
    const found = await geocodeGeoapify("k6", "Shop", "Shyamoli, Dhaka");
    expect(found).toMatchObject({ latitude: 23.774, confidence: 0.6 });
  });

  const shop = (name: string, lat: number) => ({
    result_type: "amenity",
    name,
    state_district: "Sylhet District",
    formatted: `${name}, Sylhet, Bangladesh`,
    lat,
    lon: 91.868,
  });

  test("several places named after a spot put the pin there", async () => {
    answerWith([
      shop("Zindabazar Point", 24.894),
      shop("Walton Plaza, Zindabazar", 24.895),
      shop("National Bank, Zindabazar Branch", 24.896),
    ]);
    const found = await geocodeGeoapify("k7", "", "Zindabazar, Sylhet");
    expect(found).toMatchObject({ success: true, confidence: 0.6 });
  });

  test("one or two places with the name prove nothing", async () => {
    answerWith([
      shop("Zindabazar Point", 24.894),
      shop("Zindabazar Store", 24.95),
    ]);
    const found = await geocodeGeoapify("k8", "", "Zindabazar, Sylhet");
    expect(found.success).toBe(false);
  });

  test("Google down or refusing says nothing about the address", async () => {
    globalThis.fetch = (async () =>
      Response.json({
        status: "OVER_QUERY_LIMIT",
      })) as unknown as typeof fetch;
    const found = await geocodeGoogleMaps("g1", "Shop", "Banani, Dhaka");
    expect(found).toMatchObject({ success: false, isUnavailable: true });
  });

  test("Google never answers with a town centre of our own", async () => {
    globalThis.fetch = (async () =>
      Response.json({
        status: "ZERO_RESULTS",
        results: [],
      })) as unknown as typeof fetch;
    const found = await geocodeGoogleMaps("g2", "Shop", "Feni Sadar, Feni");
    expect(found.success).toBe(false);
    expect(found.isUnavailable).toBeUndefined();
  });

  test("a bare district is placed at its town without a search", async () => {
    const asked = answerWith([]);
    const found = await geocodeGeoapify("k3", "", "Feni");
    expect(found).toMatchObject({ success: true, confidence: 0.5 });
    expect(asked).toEqual([]);
  });

  test("one workspace's answers are not shared with another key", async () => {
    const asked = answerWith([suburb("Banani", "Dhaka", 23.79, 90.4)]);
    await geocodeGeoapify("k4", "", "Banani, Dhaka");
    await geocodeGeoapify("k4", "", "Banani, Dhaka");
    const once = asked.length;
    await geocodeGeoapify("k5", "", "Banani, Dhaka");
    expect(asked.length).toBe(once * 2);
  });
});

describe("matching a sheet row to a saved business", () => {
  const saved = {
    name: "Beauty Parlour",
    phoneNormalized: "+8801700000001",
    area: "Banani, Dhaka",
    district: "Dhaka",
  };
  const row = (phoneNormalized: string, location: string) =>
    findMatchingBusiness(
      { name: "Beauty Parlour", phoneNormalized, location },
      [saved],
    );

  test("the phone decides", () => {
    expect(row("+8801700000001", "Sylhet")).toBe(saved);
  });
  test("a shared name in another place is another business", () => {
    expect(row("+8801700000002", "Zindabazar, Sylhet")).toBeUndefined();
  });
  test("a shared name in the same area is the same one", () => {
    expect(row("+8801700000002", "Road 11, Banani")).toBe(saved);
  });
});

describe("shop names", () => {
  test("spelling differences are the same shop", () => {
    expect(sameShopName("Oishi Beauty Parlours", "OISHI BEAUTY PARLOR")).toBe(
      true,
    );
  });
  test("a shared word is not enough", () => {
    expect(sameShopName("Kabab Mahal", "Food Mahal")).toBe(false);
  });
});

describe("the address the customer gave", () => {
  const saved = {
    address: "Another Shop, Road 2, Dhaka",
    area: "House 4, Road 7, Dhanmondi",
    district: "Dhaka",
  };
  test("an imported business keeps it in the area", () => {
    expect(
      writtenAddress({ ...saved, coordinateSource: "import_geocoded" }),
    ).toBe(saved.area);
  });
  test("one edited by hand has it in the address", () => {
    expect(
      writtenAddress({ ...saved, coordinateSource: "dual_verified" }),
    ).toBe(saved.address);
  });
});

describe("asking the courier about an order", () => {
  const none = {
    consignmentId: null,
    trackingCode: null,
    externalOrderId: null,
    courierInvoice: null,
    courierRequestedAt: null,
  };
  test.each([
    [{ consignmentId: "123" }, "/status_by_cid/123"],
    [{ consignmentId: "15BAEB8A" }, "/status_by_trackingcode/15BAEB8A"],
    [
      { trackingCode: "15BAEB8A", externalOrderId: "INV-1" },
      "/status_by_trackingcode/15BAEB8A",
    ],
    [{ externalOrderId: "INV 1" }, "/status_by_invoice/INV%201"],
    [
      {
        externalOrderId: "INV-1",
        courierInvoice: "INV-1-2",
        courierRequestedAt: new Date(),
      },
      "/status_by_invoice/INV-1-2",
    ],
  ])("%j", (order, path) => {
    expect(courierLookupPath({ ...none, ...order })).toBe(path);
  });
});
