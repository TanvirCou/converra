import { describe, expect, it } from "bun:test";
import { sanitizeAiReply } from "../gemini/prompts.js";
import type {
  MatchedCatalogProduct,
  ProductVisualFeatures,
} from "../gemini/vision.service.js";
import { lookAlikes, picturePrompt } from "../tools/picture-match.js";

const seen = (more: Partial<ProductVisualFeatures>): ProductVisualFeatures => ({
  ocrText: "",
  detectedCodes: [],
  detectedPrices: [],
  category: null,
  primaryColor: null,
  secondaryColors: [],
  style: null,
  pattern: null,
  description: "",
  ...more,
});
const list = [
  { name: "Leather Sandals", sku: null, category: "Shoes" },
  { name: "সুতি পাঞ্জাবি", sku: null, category: null },
  { name: "Cotton Panjabi", sku: "PNJ-12", category: "Men" },
  { name: "Red Saree", sku: "SR-1", category: "Women" },
];
const numbers = (features: ProductVisualFeatures | null) =>
  lookAlikes(list, features).map(({ number }) => number);

describe("finding what a picture may show", () => {
  it("finds a product by its name in either script", () => {
    expect(
      numbers(seen({ names: ["panjabi", "পাঞ্জাবি"], primaryColor: "white" })),
    ).toEqual([2, 3]);
  });

  it("puts the product with the code first", () => {
    expect(
      numbers(
        seen({
          names: ["saree"],
          primaryColor: "red",
          detectedCodes: ["pnj-12"],
        }),
      ),
    ).toEqual([3, 4]);
  });

  it("finds nothing in a picture of something else, or an unread one", () => {
    expect(numbers(seen({ description: "A blue bicycle" }))).toEqual([]);
    expect(numbers(null)).toEqual([]);
  });
});

describe("what the model is told about a picture", () => {
  const match = {
    name: "Jute Bag",
    price: 1250,
    currency: "BDT",
    inStock: true,
  } as MatchedCatalogProduct;

  it("names a WhatsApp catalog product only when there is one", () => {
    expect(picturePrompt({ features: null, catalogMatch: match })).toContain(
      "Jute Bag, 1,250 BDT, in stock",
    );
    expect(picturePrompt({ features: null, catalogMatch: null })).toContain(
      "a team member will check",
    );
  });
});

describe("cleaning a reply", () => {
  it("keeps product names in their own script", () => {
    expect(
      sanitizeAiReply("Eta amader মধু (বড়), দাম 450 taka.", "banglish", [
        "মধু",
        "মধু (বড়)",
      ]),
    ).toBe("Eta amader মধু (বড়), 450 taka.");
  });
});
