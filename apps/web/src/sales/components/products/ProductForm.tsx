import type { ProductInput, ProductOption } from "@converra/shared";
import { ImagePlus, Loader2, Plus, X } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { prepareProductImage } from "@/lib/product-image";
import { createProduct, updateProduct } from "@/sales/api";
import { useBusinessType } from "@/sales/business-type";
import { ProductThumb } from "./ProductThumb";

export interface EditableProduct {
  id: string;
  name: string;
  sku: string | null;
  unit: string | null;
  priceBdt: number | null;
  category: string | null;
  options: ProductOption[];
  wholesalePriceBdt: number | null;
  wholesaleMinQty: number | null;
  imageUrl: string | null;
}

interface ChoiceRow {
  key: string;
  name: string;
  price: string;
}
interface OptionRow {
  key: string;
  name: string;
  pick: ProductOption["pick"];
  choices: ChoiceRow[];
}

const newChoice = (name = "", price = ""): ChoiceRow => ({
  key: crypto.randomUUID(),
  name,
  price,
});
const newOption = (): OptionRow => ({
  key: crypto.randomUUID(),
  name: "",
  pick: "one",
  choices: [newChoice()],
});
const shown = (value: number | null) => (value === null ? "" : String(value));
/** A typed number; null when empty, NaN when it is not one. */
const typed = (value: string) => {
  if (!value.trim()) return null;
  const number = Number(value);
  return number >= 0 ? number : Number.NaN;
};

export function ProductForm({
  product,
  categories,
  onClose,
  onSaved,
}: {
  product: EditableProduct | null;
  categories: string[];
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const type = useBusinessType();
  const [name, setName] = useState(product?.name ?? "");
  const [price, setPrice] = useState(shown(product?.priceBdt ?? null));
  const [category, setCategory] = useState(product?.category ?? "");
  const [sku, setSku] = useState(product?.sku ?? "");
  const [unit, setUnit] = useState(product?.unit ?? "");
  const [wholesale, setWholesale] = useState(
    shown(product?.wholesalePriceBdt ?? null),
  );
  const [minQty, setMinQty] = useState(shown(product?.wholesaleMinQty ?? null));
  const [options, setOptions] = useState<OptionRow[]>(() =>
    (product?.options ?? []).map((option) => ({
      ...option,
      key: option.name,
      choices: option.choices.map((choice) =>
        newChoice(choice.name, shown(choice.priceBdt)),
      ),
    })),
  );
  // Undefined while the picture stays as it is.
  const [image, setImage] = useState<string | null>();
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const listId = useId();
  const edit = (key: string, change: Partial<OptionRow>) =>
    setOptions(options.map((o) => (o.key === key ? { ...o, ...change } : o)));

  // What a type has no use for still shows when the product already has it.
  const showsOptions = type.options || options.length > 0;
  const showsWholesale = type.wholesale || product?.wholesalePriceBdt != null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const input: ProductInput = {
      name: name.trim(),
      category: category.trim() || undefined,
      sku: sku.trim() || undefined,
      unit: unit.trim() || undefined,
      priceBdt: typed(price),
      wholesalePriceBdt: typed(wholesale),
      wholesaleMinQty: typed(minQty),
      options: options.map((option) => ({
        name: option.name.trim(),
        pick: option.pick,
        choices: option.choices.map((choice) => ({
          name: choice.name.trim(),
          priceBdt: typed(choice.price) ?? 0,
        })),
      })),
      imageDataUrl: image,
    };
    const numbers = [
      input.priceBdt,
      input.wholesalePriceBdt,
      input.wholesaleMinQty,
      ...(input.options ?? []).flatMap((o) => o.choices.map((c) => c.priceBdt)),
    ];
    if (!input.name) return setProblem("Enter a name.");
    if (numbers.some((number) => Number.isNaN(number))) {
      return setProblem("Enter prices and quantities as numbers.");
    }
    setBusy(true);
    const result = product
      ? await updateProduct(product.id, input)
      : await createProduct(input);
    setBusy(false);
    if (result.error) setProblem(result.error);
    else onSaved(input.name);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col gap-0 p-0"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="border-b border-slate-200 px-6 py-4 pr-12 dark:border-slate-700">
          <DialogTitle>{product ? "Edit product" : "Add product"}</DialogTitle>
          <DialogDescription>
            Orders already recorded keep the price they had.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={submit}
          onChange={() => setProblem(null)}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <Field label="Name">
              {(id) => (
                <Input
                  id={id}
                  value={name}
                  maxLength={200}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
            <PictureField
              url={image === undefined ? (product?.imageUrl ?? null) : image}
              busy={preparing}
              onBusy={setPreparing}
              onChange={setImage}
              onProblem={setProblem}
            />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Price (৳)">
                {(id) => (
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={price}
                    placeholder="Decided per order"
                    onChange={(event) => setPrice(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Unit">
                {(id) => (
                  <Input
                    id={id}
                    value={unit}
                    placeholder="Pcs, box, kg"
                    onChange={(event) => setUnit(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Category">
                {(id) => (
                  <>
                    <Input
                      id={id}
                      list={listId}
                      value={category}
                      maxLength={60}
                      onChange={(event) => setCategory(event.target.value)}
                    />
                    <datalist id={listId}>
                      {categories.map((option) => (
                        <option key={option} value={option} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
              <Field label="SKU">
                {(id) => (
                  <Input
                    id={id}
                    value={sku}
                    onChange={(event) => setSku(event.target.value)}
                  />
                )}
              </Field>
              {showsWholesale && (
                <>
                  <Field label="Wholesale price (৳)">
                    {(id) => (
                      <Input
                        id={id}
                        inputMode="decimal"
                        value={wholesale}
                        onChange={(event) => setWholesale(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="From this quantity">
                    {(id) => (
                      <Input
                        id={id}
                        inputMode="decimal"
                        value={minQty}
                        onChange={(event) => setMinQty(event.target.value)}
                      />
                    )}
                  </Field>
                </>
              )}
            </div>

            {showsOptions && (
              <section className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold">Options</h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Size, colour or add-ons. Each price is added to the price
                    above.
                  </p>
                </div>
                {options.map((option, index) => (
                  <OptionEditor
                    key={option.key}
                    option={option}
                    number={index + 1}
                    onChange={(change) => edit(option.key, change)}
                    onRemove={() =>
                      setOptions(options.filter((o) => o.key !== option.key))
                    }
                  />
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={options.length >= 10}
                  onClick={() => setOptions([...options, newOption()])}
                >
                  <Plus /> Add option
                </Button>
              </section>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-6 py-4 dark:border-slate-700">
            {problem && (
              <p
                role="alert"
                className="mr-auto text-sm text-red-600 dark:text-red-400"
              >
                {problem}
              </p>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || preparing}>
              {busy && <Loader2 className="animate-spin" />} Save product
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PictureField({
  url,
  busy,
  onBusy,
  onChange,
  onProblem,
}: {
  url: string | null;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onChange: (image: string | null) => void;
  onProblem: (problem: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    onBusy(true);
    try {
      onChange(await prepareProductImage(file));
    } catch (error) {
      onProblem(
        error instanceof Error
          ? error.message
          : "This picture could not be opened.",
      );
    } finally {
      onBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-4">
      <ProductThumb url={url} className="size-20" />
      <div className="space-y-2">
        <p className="text-sm font-medium">Picture</p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? <Loader2 className="animate-spin" /> : <ImagePlus />}
            {url ? "Change picture" : "Add picture"}
          </Button>
          {url && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => onChange(null)}
            >
              Remove
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          className="hidden"
          aria-label="Product picture"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Choosing the same file again has to count as a choice.
            event.target.value = "";
            void choose(file);
          }}
        />
      </div>
    </div>
  );
}

function OptionEditor({
  option,
  number,
  onChange,
  onRemove,
}: {
  option: OptionRow;
  number: number;
  onChange: (change: Partial<OptionRow>) => void;
  onRemove: () => void;
}) {
  const { choices } = option;
  const edit = (key: string, change: Partial<ChoiceRow>) =>
    onChange({
      choices: choices.map((c) => (c.key === key ? { ...c, ...change } : c)),
    });
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
      <div className="flex items-center gap-2">
        <Input
          className="min-w-0 flex-1"
          value={option.name}
          maxLength={60}
          placeholder="Size"
          aria-label={`Name of option ${number}`}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <Select
          value={option.pick}
          onValueChange={(pick) =>
            onChange({ pick: pick as OptionRow["pick"] })
          }
        >
          <SelectTrigger
            className="w-36 shrink-0"
            aria-label={`How many to choose of ${option.name || `option ${number}`}`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="one">Choose one</SelectItem>
            <SelectItem value="any">Choose any</SelectItem>
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={`Remove ${option.name || `option ${number}`}`}
          onClick={onRemove}
        >
          <X />
        </Button>
      </div>
      <ul className="space-y-2 pl-4">
        {choices.map((choice, index) => (
          <li key={choice.key} className="flex items-center gap-2">
            <Input
              className="min-w-0 flex-1"
              value={choice.name}
              maxLength={60}
              placeholder={index === 0 ? "Regular" : "Large"}
              aria-label={`Choice ${index + 1} of ${option.name || `option ${number}`}`}
              onChange={(event) =>
                edit(choice.key, { name: event.target.value })
              }
            />
            <span className="text-sm">+৳</span>
            <Input
              className="w-20 text-right tabular-nums"
              value={choice.price}
              inputMode="decimal"
              placeholder="0"
              aria-label={`Extra price of ${choice.name || `choice ${index + 1}`}`}
              onChange={(event) =>
                edit(choice.key, { price: event.target.value })
              }
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={choices.length === 1}
              aria-label={`Remove ${choice.name || `choice ${index + 1}`}`}
              onClick={() =>
                onChange({
                  choices: choices.filter((c) => c.key !== choice.key),
                })
              }
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={choices.length >= 30}
        onClick={() => onChange({ choices: [...choices, newChoice()] })}
      >
        <Plus /> Add choice
      </Button>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
    </div>
  );
}
