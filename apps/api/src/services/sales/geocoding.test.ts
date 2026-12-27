import { afterEach, describe, expect, test } from "bun:test";
import { extractDistrictFromText } from "@converra/shared";
import { courierLookupPath } from "./courier.service.js";
import { geocodeGeoapify } from "./geocoding.js";
import { findMatchingBusiness } from "./place-matching.js";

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
    const found = await geocodeGeoapify("k2", "Shop", "Shyamoli, Dhaka");
    expect(found.success).toBe(false);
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
