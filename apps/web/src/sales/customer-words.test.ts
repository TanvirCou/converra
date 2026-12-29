import { describe, expect, test } from "bun:test";
import { customerWords } from "./customer-words";

describe("what a workspace calls the people it sells to", () => {
  test("a shop and a restaurant have customers", () => {
    for (const type of ["shop", "restaurant"] as const) {
      const say = customerWords(type);
      expect(say("Businesses")).toBe("Customers");
      expect(say("Add Business")).toBe("Add Customer");
      expect(say("Business name is required.")).toBe(
        "Customer name is required.",
      );
      expect(say("64 client businesses and 538 orders")).toBe(
        "64 customers and 538 orders",
      );
      expect(say("Deleted 3 business(es).")).toBe("Deleted 3 customer(s).");
      expect(say("🟢 Client (8 orders)")).toBe("🟢 Customer (8 orders)");
      expect(say("Clients, nearby prospects")).toBe(
        "Customers, nearby prospects",
      );
      expect(say("the client's pin")).toBe("the customer's pin");
    }
  });

  test("a distributor, and a workspace that chose no type, keep businesses", () => {
    for (const type of ["distributor", "general", null, undefined] as const) {
      expect(customerWords(type)("Add Business")).toBe("Add Business");
    }
  });
});
