import type { DraftGap, OrderDraft } from "./types/sales";

/** What still has to be asked, for the member who checks the draft. */
export function gapLabel(gap: DraftGap): string {
  switch (gap.need) {
    case "fulfilment":
      return "delivery or pickup";
    case "address":
      return "address";
    case "phone":
      return "phone number";
    case "table":
      return "table";
    case "choice":
      return `${gap.option} of ${gap.item}`;
    case "price":
      return `price of ${gap.item}`;
  }
}

/** Known prices only; `gaps` says when one is missing. */
export function draftTotal(
  draft: Pick<OrderDraft, "items" | "deliveryFeeBdt">,
): number {
  const goods = draft.items.reduce(
    (sum, item) => sum + item.quantity * (item.unitPriceBdt ?? 0),
    0,
  );
  return Math.round((goods + (draft.deliveryFeeBdt ?? 0)) * 100) / 100;
}
