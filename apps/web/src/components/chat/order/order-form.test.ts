import { describe, expect, it } from "bun:test";
import {
  addProduct,
  amount,
  fromDraftItem,
  fromItem,
  newLine,
  orderProblem,
  orderSummary,
  orderTotal,
  parsePin,
  withQuantity,
} from "./order-form";

const rice = {
  id: "p1",
  name: "Rice",
  priceBdt: 550,
  options: [],
  wholesalePriceBdt: null,
  wholesaleMinQty: null,
  isAvailable: true,
  stockQty: null,
  imageUrl: null,
};

describe("order form", () => {
  it("adds one more when a product is tapped again", () => {
    const lines = addProduct(addProduct([], rice), rice);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ quantity: "2", price: "550" });
  });

  it("adds nothing to a line that has a wish of its own", () => {
    const special = { ...addProduct([], rice)[0], note: "Less salt" };
    const lines = addProduct([special], rice);
    expect(lines.map((line) => [line.quantity, line.note])).toEqual([
      ["1", "Less salt"],
      ["1", null],
    ]);
    // A note that was opened and left empty is none.
    expect(addProduct([{ ...special, note: " " }], rice)).toHaveLength(1);
  });

  it("tells the customer when it comes, and each wish", () => {
    const text = orderSummary({
      orderNumber: "7",
      items: [
        {
          sourceProductName: "Cake",
          quantity: 1,
          unitPriceBdt: 900,
          note: "Happy Birthday Rafi",
        },
      ],
      fulfilment: "pickup",
      neededAt: "2027-01-01T17:00",
      totalBdt: 900,
    });
    expect(text).toContain("1 x Cake: ৳900\n   Happy Birthday Rafi\n");
    expect(text).toContain("Needed: Fri 1 Jan, 5:00 PM");
  });

  it("leaves an unknown price of an AI order to be filled in", () => {
    const item = {
      productId: "p1",
      sourceProductName: "Rice",
      quantity: 3,
      unitPriceBdt: null,
      choices: [],
    };
    const form = {
      lines: [fromDraftItem(item)],
      fee: "",
      fulfilment: "pickup" as const,
      tableName: "",
      name: "Karim",
      phone: "",
      address: "",
      neededDay: null,
      paid: "",
    };
    expect(orderProblem(form)).toBe("Enter a price for Rice.");
    form.lines = [fromDraftItem({ ...item, unitPriceBdt: 550 })];
    expect(orderProblem(form)).toBeNull();
    // The catalog's price still follows the quantity.
    expect(withQuantity(form.lines[0], "4", rice).price).toBe("550");
  });

  it("keeps each set of choices on its own line", () => {
    const pizza = {
      ...rice,
      name: "Pizza",
      options: [
        {
          name: "Size",
          pick: "one" as const,
          choices: [
            { name: "Small", priceBdt: 0 },
            { name: "Large", priceBdt: 200 },
          ],
        },
      ],
    };
    const large = [{ option: "Size", name: "Large" }];
    let lines = addProduct([], pizza, large);
    lines = addProduct(lines, pizza, [{ option: "Size", name: "Small" }]);
    lines = addProduct(lines, pizza, large);
    expect(lines).toMatchObject([
      { name: "Pizza (Large)", quantity: "2", price: "750" },
      { name: "Pizza (Small)", quantity: "1", price: "550" },
    ]);
  });

  it("uses the wholesale price from its quantity up", () => {
    const oil = { ...rice, wholesalePriceBdt: 500, wholesaleMinQty: 10 };
    const [line] = addProduct([], oil);
    const many = withQuantity(line, "10", oil);
    expect(many.price).toBe("500");
    expect(withQuantity(many, "9", oil).price).toBe("550");
    // A price agreed by hand stays.
    expect(withQuantity({ ...line, price: "520" }, "10", oil).price).toBe(
      "520",
    );
  });

  it("leaves the price open when the product has none", () => {
    expect(addProduct([], { ...rice, priceBdt: null })[0].price).toBe("");
  });

  it("reads amounts and refuses anything else", () => {
    expect(amount(" 12.5 ")).toBe(12.5);
    for (const bad of ["", "abc", "-1", "Infinity"]) {
      expect(amount(bad)).toBeNull();
    }
  });

  it("totals the lines and the delivery charge", () => {
    const lines = [
      newLine({ quantity: "3", price: "0.1" }),
      newLine({ quantity: "1.5", price: "100" }),
    ];
    expect(orderTotal(lines, "60")).toBe(210.3);
    expect(orderTotal(lines, "")).toBe(150.3);
  });

  it("names the first thing to fix", () => {
    const form = {
      lines: [
        fromItem({
          productId: "p1",
          sourceProductName: "Rice",
          quantity: 1,
          unitPriceBdt: 0,
        }),
      ],
      fee: "",
      paid: "",
      fulfilment: "delivery" as const,
      tableName: "",
      name: "Karim",
      phone: "01711000001",
      address: "Mirpur",
      neededDay: null,
    };
    expect(orderProblem(form)).toBeNull();
    expect(orderProblem({ ...form, neededDay: "" })).toMatch(/day/);
    expect(orderProblem({ ...form, neededDay: "2027-01-01" })).toBeNull();
    expect(orderProblem({ ...form, name: " " })).toMatch(/name/);
    expect(orderProblem({ ...form, phone: "" })).toMatch(/phone/);
    expect(orderProblem({ ...form, address: "" })).toMatch(/address/);
    expect(
      orderProblem({ ...form, fulfilment: "pickup", phone: "", address: "" }),
    ).toBeNull();
    expect(orderProblem({ ...form, fulfilment: "dine_in" })).toMatch(/table/);
    expect(orderProblem({ ...form, lines: [] })).toMatch(/one item/);
    expect(
      orderProblem({ ...form, lines: [newLine({ name: "Rice" })] }),
    ).toMatch(/price for Rice/);
    expect(
      orderProblem({
        ...form,
        lines: [newLine({ name: "Rice", price: "5", quantity: "0" })],
      }),
    ).toMatch(/quantity for Rice/);
    expect(orderProblem({ ...form, fee: "free" })).toMatch(/charge/);
    expect(orderProblem({ ...form, paid: "yes" })).toMatch(/received/);
    expect(orderProblem({ ...form, paid: "9999999" })).toMatch(/more than/);
  });

  it("finds a pin in coordinates and full map links", () => {
    const pin = { latitude: 23.8069, longitude: 90.3687 };
    expect(parsePin("23.8069, 90.3687")).toEqual(pin);
    expect(parsePin("https://www.google.com/maps?q=23.8069%2C90.3687")).toEqual(
      pin,
    );
    expect(
      parsePin(
        "https://www.google.com/maps/place/X/@23.70,90.40,15z/data=!3d23.8069!4d90.3687",
      ),
    ).toEqual(pin);
    expect(parsePin("https://maps.app.goo.gl/abc")).toBeNull();
    expect(parsePin("House 4, Road 10")).toBeNull();
    expect(parsePin("95.1234, 90.3687")).toBeNull();
  });

  it("writes a summary the customer can check", () => {
    const items = [
      {
        productId: "p1",
        sourceProductName: "Rice",
        quantity: 2,
        unitPriceBdt: 550,
      },
    ];
    const text = orderSummary({
      orderNumber: "ORD-1",
      items,
      fulfilment: "delivery",
      address: "Mirpur 10",
      phone: "01711000001",
      deliveryFeeBdt: 60,
      totalBdt: 1160,
    });
    expect(text).toContain("2 x Rice: ৳1,100");
    expect(text).toContain("Delivery charge: ৳60\nTotal: ৳1,160");
    expect(text).toContain("Delivery to: Mirpur 10");
    expect(text).not.toContain("Paid");
    const advance = orderSummary({
      orderNumber: "ORD-1",
      items,
      fulfilment: "pickup",
      totalBdt: 1100,
      paidBdt: 200,
      bkashNumber: "01700000000",
    });
    expect(advance).toContain(
      "Total: ৳1,100\nPaid: ৳200\nDue: ৳900\nYou can pay by bKash: 01700000000",
    );
    const pickup = orderSummary({
      orderNumber: "ORD-2",
      items,
      fulfilment: "pickup",
      totalBdt: 1100,
    });
    expect(pickup).toContain("pick it up");
    expect(pickup).not.toContain("Delivery");
    const table = orderSummary({
      orderNumber: "ORD-3",
      items,
      fulfilment: "dine_in",
      tableName: "5",
      totalBdt: 1100,
    });
    expect(table).toContain("Table: 5");
    expect(table).not.toContain("pick it up");
  });
});
