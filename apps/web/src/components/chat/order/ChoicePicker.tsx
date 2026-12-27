import type { ChatOrderStart, ItemChoice } from "@converra/shared";
import { productUnitPrice } from "@converra/shared";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBdt } from "@/lib/api/billing";
import { cn } from "@/lib/utils";

/** Size, colour and add-ons of a product, before it goes on the order. */
export function ChoicePicker({
  product,
  onAdd,
  onCancel,
}: {
  product: ChatOrderStart["products"][number];
  onAdd: (choices: ItemChoice[]) => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = useState<ItemChoice[]>([]);
  const isPicked = (option: string, name: string) =>
    picked.some((c) => c.option === option && c.name === name);
  const missing = product.options.find(
    (option) =>
      option.pick === "one" && !picked.some((c) => c.option === option.name),
  );
  // In the order of the menu, so the same dish always reads the same.
  const choices = product.options.flatMap((option) =>
    option.choices
      .filter((choice) => isPicked(option.name, choice.name))
      .map((choice) => ({ option: option.name, name: choice.name })),
  );
  const price = productUnitPrice(product, choices, 1);

  const toggle = (option: string, name: string, one: boolean) =>
    setPicked(
      isPicked(option, name)
        ? picked.filter((c) => c.option !== option || c.name !== name)
        : [
            ...picked.filter((c) => !one || c.option !== option),
            { option, name },
          ],
    );

  return (
    <section
      aria-label={`Options for ${product.name}`}
      className="space-y-3 rounded-lg border border-brand-300 bg-brand-50/50 p-3 dark:border-brand-500/40 dark:bg-brand-500/5"
    >
      <p className="text-sm font-semibold">{product.name}</p>
      {product.options.map((option) => (
        <div
          key={option.name}
          role="group"
          aria-label={option.name}
          className="space-y-1.5"
        >
          <p className="text-sm">
            {option.name}
            <span className="ml-2 text-xs text-gray-500 dark:text-dark-text-tertiary">
              {option.pick === "one" ? "choose one" : "optional"}
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {option.choices.map((choice) => {
              const on = isPicked(option.name, choice.name);
              return (
                <button
                  key={choice.name}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    toggle(option.name, choice.name, option.pick === "one")
                  }
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-sm",
                    on
                      ? "brand-fill border-transparent text-white"
                      : "border-gray-300 bg-white hover:border-brand-500 dark:border-dark-border dark:bg-transparent",
                  )}
                >
                  {choice.name}
                  {choice.priceBdt > 0 && ` +${formatBdt(choice.priceBdt)}`}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={missing !== undefined}
          onClick={() => onAdd(choices)}
        >
          {missing
            ? `Choose ${missing.name.toLowerCase()}`
            : `Add${price === null ? "" : ` for ${formatBdt(price)}`}`}
        </Button>
      </div>
    </section>
  );
}
