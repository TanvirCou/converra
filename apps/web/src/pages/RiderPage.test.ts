import { describe, expect, it } from "bun:test";
import { mapLink } from "./RiderPage";

describe("rider map link", () => {
  it("prefers the pin, then the address", () => {
    const pin = { latitude: 23.8, longitude: 90.4 };
    expect(mapLink({ pin, address: "Mirpur" })).toEndWith(
      "destination=23.8%2C90.4",
    );
    expect(mapLink({ pin: null, address: "House 5 & 6, Mirpur" })).toEndWith(
      "destination=House%205%20%26%206%2C%20Mirpur",
    );
    expect(mapLink({ pin: null, address: null })).toBeNull();
  });
});
