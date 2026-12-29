interface Offered {
  name: string;
  unit: string | null;
  priceBdt: number | null;
  options: { pick: "one" | "any"; choices: { priceBdt: number }[] }[];
}

/** What a customer reads about a product. Choices that cost extra say so. */
export function productText(product: Offered): string {
  const { name, unit, priceBdt, options } = product;
  if (priceBdt === null) return name;
  const extra = options.some((o) => o.choices.some((c) => c.priceBdt > 0));
  // One choice of these has to be made, so its cheapest is always added.
  const least = options
    .filter((o) => o.pick === "one")
    .reduce(
      (sum, o) => sum + Math.min(...o.choices.map((c) => c.priceBdt)),
      priceBdt,
    );
  const price = `${extra ? "From " : ""}৳${least.toLocaleString("en-US")}`;
  return `${name}\n${price}${unit ? ` / ${unit}` : ""}`;
}
