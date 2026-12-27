import type {
  StockInput,
  StockMovement,
  StockOverview,
  StockProduct,
} from "@converra/shared";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/contexts/workspace-context";
import { cn } from "@/lib/utils";
import { changeStock, setLowStock, stopCounting } from "../api";
import { useRouter } from "../compat/navigation";
import { salesPath } from "../compat/paths";
import { PageHeader, useSales, useStock, WhenLoaded } from "./SalesLayout";

const muted = "text-slate-500 dark:text-slate-400";
const card = "rounded-xl border glass-card p-5";
const rows = "divide-y divide-slate-200 dark:divide-slate-800";
const SHOWN = 50;

type Product = Pick<StockProduct, "id" | "name" | "unit"> &
  Partial<StockProduct>;

const count = (value: number, unit: string | null) =>
  `${value.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;

export function StockPage() {
  const stock = useStock();
  const { can } = useWorkspace();
  const canChange = can("can_manage_products");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Product | null>(null);
  const matches = <T extends { name: string }>(products: T[]) =>
    products.filter((p) =>
      p.name.toLowerCase().includes(q.trim().toLowerCase()),
    );
  return (
    <div className="space-y-6">
      <PageHeader title="Stock">
        Orders take goods out by themselves, and cancelled ones put them back.
        Products you do not count can always be sold.
      </PageHeader>
      <WhenLoaded queries={{ stock }}>
        {(data) => (
          <>
            <Input
              type="search"
              value={q}
              placeholder="Search products"
              aria-label="Search products"
              className="max-w-sm"
              onChange={(event) => setQ(event.target.value)}
            />
            <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
              <Counted
                products={matches(data.stock.counted)}
                onOpen={setOpen}
              />
              <Uncounted
                products={matches(data.stock.uncounted)}
                onOpen={canChange ? setOpen : undefined}
              />
            </div>
          </>
        )}
      </WhenLoaded>
      {open && (
        <StockDialog
          key={open.id}
          product={open}
          canChange={canChange}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function Counted({
  products,
  onOpen,
}: {
  products: StockOverview["counted"];
  onOpen: (product: Product) => void;
}) {
  return (
    <section className={cn(card, "space-y-3")}>
      <h2 className="font-semibold">Counted products</h2>
      {products.length === 0 ? (
        <p className={cn("text-sm", muted)}>
          Nothing here yet. Enter how many you have of a product to start.
        </p>
      ) : (
        <ul className={cn(rows, "text-sm")}>
          {products.map((product) => (
            <li
              key={product.id}
              className="flex items-center justify-between gap-4 py-2.5"
            >
              <div className="min-w-0">
                <p className="break-words font-medium">{product.name}</p>
                {product.isLow && (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                    {product.stockQty < 0
                      ? "More ordered than there was"
                      : product.stockQty === 0
                        ? "None left"
                        : "Running out"}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span className="font-semibold tabular-nums">
                  {count(product.stockQty, product.unit)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Open the stock of ${product.name}`}
                  onClick={() => onOpen(product)}
                >
                  Open
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Uncounted({
  products,
  onOpen,
}: {
  products: StockOverview["uncounted"];
  onOpen?: (product: Product) => void;
}) {
  return (
    <section className={cn(card, "space-y-3")}>
      <h2 className="font-semibold">Not counted</h2>
      {products.length === 0 ? (
        <p className={cn("text-sm", muted)}>Every product is counted.</p>
      ) : (
        <ul className={cn(rows, "text-sm")}>
          {products.slice(0, SHOWN).map((product) => (
            <li
              key={product.id}
              className="flex items-center justify-between gap-4 py-2"
            >
              <span className="min-w-0 break-words">{product.name}</span>
              {onOpen && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Start counting ${product.name}`}
                  onClick={() => onOpen(product)}
                >
                  Start counting
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {products.length > SHOWN && (
        <p className={cn("text-xs", muted)}>
          {products.length - SHOWN} more. Search to find them.
        </p>
      )}
    </section>
  );
}

const KINDS: { kind: StockInput["kind"]; label: string; ask: string }[] = [
  { kind: "received", label: "Goods came in", ask: "How many came in?" },
  { kind: "lost", label: "Lost or damaged", ask: "How many are gone?" },
  { kind: "count", label: "Counted again", ask: "How many are there now?" },
];

function StockDialog({
  product,
  canChange,
  onClose,
}: {
  product: Product;
  canChange: boolean;
  onClose: () => void;
}) {
  const counted = product.stockQty !== undefined;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{product.name}</DialogTitle>
          <DialogDescription>
            {counted
              ? `${count(product.stockQty ?? 0, product.unit)} in stock.`
              : "Count what is free to sell now. Leave out goods already promised in open orders: those orders will not change this count."}
          </DialogDescription>
        </DialogHeader>
        {canChange && (
          <ChangeForm product={product} counted={counted} onSaved={onClose} />
        )}
        {counted && canChange && <LowStock product={product} />}
        {counted && <History productId={product.id} />}
        {counted && canChange && (
          <StopCounting product={product} onDone={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChangeForm({
  product,
  counted,
  onSaved,
}: {
  product: Product;
  counted: boolean;
  onSaved: () => void;
}) {
  const router = useRouter();
  // Sent with every try, so a lost answer cannot change the stock twice.
  const [id] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<StockInput["kind"]>(
    counted ? "received" : "count",
  );
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = Number(quantity);
    if (quantity.trim() === "" || !(value >= 0)) {
      setProblem("Enter a quantity.");
      return;
    }
    setBusy(true);
    const result = await changeStock({
      id,
      productId: product.id,
      kind,
      quantity: value,
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (result.error) {
      setProblem(result.error);
      return;
    }
    toast.success(
      `${product.name}: ${count(result.stockQty ?? value, product.unit)} in stock.`,
    );
    router.refresh();
    onSaved();
  };

  return (
    <form
      onSubmit={submit}
      onChange={() => setProblem(null)}
      noValidate
      className="space-y-3"
    >
      {counted && (
        <div
          role="group"
          aria-label="What happened"
          className="flex flex-wrap gap-2"
        >
          {KINDS.map((option) => (
            <button
              key={option.kind}
              type="button"
              aria-pressed={kind === option.kind}
              onClick={() => setKind(option.kind)}
              className={cn(
                "rounded-lg border px-3 py-1.5 text-sm font-medium",
                kind === option.kind
                  ? "brand-fill border-transparent text-white"
                  : "border-slate-300 dark:border-slate-700",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <label className="block text-sm font-medium">
          {counted
            ? KINDS.find((option) => option.kind === kind)?.ask
            : "How many are there?"}
          <Input
            className="mt-1"
            inputMode="decimal"
            autoFocus
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </label>
        <label className="block text-sm font-medium">
          Note (optional)
          <Input
            className="mt-1"
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {problem}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        {counted ? "Save change" : "Start counting"}
      </Button>
    </form>
  );
}

function LowStock({ product }: { product: Product }) {
  const router = useRouter();
  const [value, setValue] = useState(product.lowStockQty?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const low = value.trim() === "" ? undefined : Number(value);
    if (low !== undefined && !(low >= 0)) {
      toast.error("Enter a quantity.");
      return;
    }
    setBusy(true);
    const result = await setLowStock(product.id, low);
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      toast.success(low === undefined ? "Warning off." : "Warning saved.");
      router.refresh();
    }
  };
  return (
    <form
      onSubmit={save}
      noValidate
      className="flex flex-wrap items-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800"
    >
      <label className="block text-sm font-medium">
        Warn when this many are left
        <Input
          className="mt-1 w-32"
          inputMode="decimal"
          value={value}
          placeholder="0"
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <Button type="submit" variant="outline" disabled={busy}>
        Save warning
      </Button>
    </form>
  );
}

const REASONS: Record<StockMovement["kind"], string> = {
  order: "Order",
  received: "Goods came in",
  lost: "Lost or damaged",
  count: "Counted",
};

function History({ productId }: { productId: string }) {
  const history = useSales<StockMovement[]>("getStockHistory", [productId]);
  return (
    <section className="space-y-1 border-t border-slate-200 pt-4 dark:border-slate-800">
      <h3 className="text-sm font-semibold">What changed it</h3>
      <WhenLoaded queries={{ history }}>
        {(data) => (
          <ul className={cn(rows, "max-h-64 overflow-y-auto text-sm")}>
            {data.history.map((move) => (
              <li
                key={move.id}
                className="flex justify-between gap-4 py-2 pr-2"
              >
                <div className="min-w-0">
                  {move.orderId ? (
                    <Link
                      to={salesPath(`/dashboard/orders/${move.orderId}`)}
                      className="break-words font-medium hover:underline"
                    >
                      Order {move.orderNumber}
                    </Link>
                  ) : (
                    <span className="font-medium">
                      {move.kind === "order"
                        ? (move.note ?? REASONS.order)
                        : REASONS[move.kind]}
                    </span>
                  )}
                  <span className={cn("block break-words text-xs", muted)}>
                    {[
                      new Date(move.createdAt).toLocaleString("en-GB", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      }),
                      move.by,
                      move.kind !== "order" && move.note,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <span className="font-semibold">
                    {move.quantity > 0 ? "+" : ""}
                    {move.quantity.toLocaleString("en-US")}
                  </span>
                  <span className={cn("block text-xs", muted)}>
                    {move.stockAfter.toLocaleString("en-US")} left
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </WhenLoaded>
    </section>
  );
}

function StopCounting({
  product,
  onDone,
}: {
  product: Product;
  onDone: () => void;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const stop = async () => {
    const result = await stopCounting(product.id);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(`${product.name} is no longer counted.`);
    router.refresh();
    onDone();
  };
  return (
    <div className="border-t border-slate-200 pt-4 text-sm dark:border-slate-800">
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex-1 basis-52">
            Stop counting? It can then be sold without a limit, and you would
            have to count it anew.
          </p>
          <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
            Keep counting
          </Button>
          <Button variant="destructive" size="sm" onClick={stop}>
            Stop counting
          </Button>
        </div>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setAsking(true)}>
          Stop counting this product
        </Button>
      )}
    </div>
  );
}
