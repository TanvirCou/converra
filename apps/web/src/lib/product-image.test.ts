import { describe, expect, test } from "bun:test";
import { productText } from "@converra/shared";
import {
  fitWithin,
  pictureFileName,
  prepareProductImage,
} from "./product-image";

describe("product pictures", () => {
  test("shrink to fit without changing shape", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(300, 200)).toEqual({ width: 300, height: 200 });
    expect(fitWithin(5000, 2)).toEqual({ width: 640, height: 1 });
  });

  test("go out with the name and price, and nothing internal", () => {
    const tea = { name: "Tea", unit: "pack", priceBdt: 210, options: [] };
    expect(productText(tea)).toBe("Tea\n৳210 / pack");
    expect(productText({ ...tea, unit: null })).toBe("Tea\n৳210");
    expect(productText({ ...tea, priceBdt: null })).toBe("Tea");
    const size = {
      pick: "one" as const,
      choices: [{ priceBdt: 20 }, { priceBdt: 80 }],
    };
    const addOn = { pick: "any" as const, choices: [{ priceBdt: 30 }] };
    expect(productText({ ...tea, options: [size, addOn] })).toBe(
      "Tea\nFrom ৳230 / pack",
    );
  });

  test("get a file name that is safe anywhere", () => {
    expect(pictureFileName("Rice 1/2 kg (new)")).toBe("Rice 1 2 kg new.jpg");
    expect(pictureFileName("../চাল")).toBe("চাল.jpg");
    expect(pictureFileName("***")).toBe("Product.jpg");
  });

  test("refuse a file that is no picture, or far too large", async () => {
    const file = (size: number, type: string) =>
      ({ name: "a", size, type }) as File;
    await expect(
      prepareProductImage(file(10, "application/pdf")),
    ).rejects.toThrow("Choose a PNG");
    await expect(
      prepareProductImage(file(16 * 1024 * 1024, "image/jpeg")),
    ).rejects.toThrow("Picture must be 15 MB or smaller.");
  });
});
