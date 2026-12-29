import type {
  BusinessType,
  Fulfilment,
  ItemChoice,
  OrderStageInput,
  ProductOption,
} from "./types/sales";

export interface BusinessTypeProfile {
  label: string;
  description: string;
  /** What this business calls its product list. */
  catalog: string;
  /** What it calls the screen of open orders. */
  board: string;
  /** The first one is what a new order starts with. */
  fulfilments: Fulfilment[];
  newCustomer: "business" | "person";
  /** Its screens say "customer" where the others say "business". */
  sellsToPeople: boolean;
  /** Product fields that make sense here. */
  options: boolean;
  wholesale: boolean;
  steps: OrderStageInput[];
}

const DELIVERY_STEPS = ["On the way", "With courier"];

const steps = (open: string[], delivered = "Delivered"): OrderStageInput[] => [
  ...open.map((name) => ({
    name,
    status: "PENDING" as const,
    deliveryOnly: DELIVERY_STEPS.includes(name),
  })),
  { name: delivered, status: "COMPLETED" },
  { name: "Cancelled", status: "CANCELLED" },
];

/**
 * How each kind of business works, in the order the settings offer them. A
 * workspace may change its steps later.
 */
export const BUSINESS_TYPES: Record<BusinessType, BusinessTypeProfile> = {
  shop: {
    label: "Online shop",
    description: "Products with sizes and colours, packed and sent by courier.",
    catalog: "Products",
    board: "Open orders",
    fulfilments: ["delivery", "pickup"],
    newCustomer: "person",
    sellsToPeople: true,
    options: true,
    wholesale: false,
    steps: steps(["New", "Confirmed", "Packed", "With courier"]),
  },
  distributor: {
    label: "Distributor",
    description: "Wholesale prices by quantity, for shops you supply.",
    catalog: "Products",
    board: "Open orders",
    fulfilments: ["delivery", "pickup"],
    newCustomer: "business",
    sellsToPeople: false,
    options: false,
    wholesale: true,
    steps: steps(["New", "Approved", "Loaded", "On the way"]),
  },
  restaurant: {
    label: "Online food",
    description:
      "For home kitchens, bakeries and restaurants that take orders in chat.",
    catalog: "Menu",
    board: "Kitchen",
    fulfilments: ["delivery", "pickup", "dine_in"],
    newCustomer: "person",
    sellsToPeople: true,
    options: true,
    wholesale: false,
    steps: steps(["New", "Cooking", "Ready", "On the way"]),
  },
  general: {
    label: "Other business",
    description: "Everything available, nothing assumed.",
    catalog: "Products",
    board: "Open orders",
    fulfilments: ["delivery", "pickup"],
    newCustomer: "person",
    sellsToPeople: false,
    options: true,
    wholesale: true,
    steps: steps(["New", "Confirmed", "On the way"]),
  },
};

export const FULFILMENT_LABELS: Record<Fulfilment, string> = {
  delivery: "Delivery",
  pickup: "Pickup",
  dine_in: "At a table",
};

/**
 * Today's price of one unit, or null when the product has none, or when a
 * choice is no longer offered.
 */
export function productUnitPrice(
  product: {
    priceBdt: number | null;
    wholesalePriceBdt: number | null;
    wholesaleMinQty: number | null;
    options: ProductOption[];
  },
  choices: ItemChoice[],
  quantity: number,
): number | null {
  const wholesale =
    product.wholesalePriceBdt !== null &&
    product.wholesaleMinQty !== null &&
    quantity >= product.wholesaleMinQty;
  const base = wholesale ? product.wholesalePriceBdt : product.priceBdt;
  if (base === null) return null;
  let total = base;
  for (const choice of choices) {
    const offered = findChoice(product.options, choice);
    if (!offered) return null;
    total += offered.priceBdt;
  }
  return Math.round(total * 100) / 100;
}

export const findChoice = (options: ProductOption[], choice: ItemChoice) =>
  options
    .find((option) => option.name === choice.option)
    ?.choices.find((offered) => offered.name === choice.name);

/** "Burger (Large, Extra cheese)", as written on the order. */
export const itemName = (product: string, choices: ItemChoice[]) =>
  choices.length > 0
    ? `${product} (${choices.map((choice) => choice.name).join(", ")})`
    : product;
