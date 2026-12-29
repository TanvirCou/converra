import {
  type AutocompleteSuggestion,
  BUSINESS_TYPES,
  type ChatOrderInput,
  type ChatOrderResult,
  type ChatOrderStart,
  FULFILMENT_LABELS,
  findShort,
  gapLabel,
  isSoldOut,
  type OrderDraft,
  shopDay,
} from "@converra/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, Loader2, MapPin, Minus, Plus, X } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import {
  createChatOrder,
  rejectOrderDraft,
  salesQuery,
  searchOrderAddress,
} from "@/sales/api";
import { salesPath } from "@/sales/compat/paths";
import {
  fromNeededDraft,
  type NeededDraft,
  NeededFields,
  toNeededDraft,
} from "@/sales/components/orders/NeededAt";
import {
  type PaymentDraft,
  PaymentFields,
} from "@/sales/components/payments/PaymentFields";
import { ProductThumb } from "@/sales/components/products/ProductThumb";
import { useComposerInsert } from "@/stores/composer-insert";
import { ChoicePicker } from "./ChoicePicker";
import {
  addProduct,
  amount,
  fromDraftItem,
  fromItem,
  newLine,
  type OrderLine,
  orderProblem,
  orderSummary,
  orderTotal,
  parsePin,
  withQuantity,
} from "./order-form";

const muted = "text-xs text-gray-500 dark:text-dark-text-tertiary";
const chip =
  "rounded-lg border px-3 py-1.5 text-left text-sm hover:border-brand-500 hover:bg-brand-50 dark:hover:bg-brand-500/10";
const divider = "border-gray-200 dark:border-dark-border";

/** A saved customer the order may be for. */
export interface OrderCustomer {
  id: string;
  name: string;
  phoneRaw?: string | null;
  area?: string | null;
  district?: string | null;
}

interface Props {
  /** The chat the order is taken in, if any. */
  contactId?: string;
  chatId?: string | null;
  /** The saved customer an order taken elsewhere is for. */
  businessId?: string;
  /** Without a chat or a customer, one of these is picked first. */
  customers?: OrderCustomer[];
  onClose: () => void;
}

export function ChatOrderDialog({
  contactId,
  chatId,
  businessId,
  customers = [],
  onClose,
}: Props) {
  const { activeWorkspace } = useWorkspace();
  const [picked, setPicked] = useState<{
    businessId?: string;
    name?: string;
    phone?: string;
  } | null>(contactId || businessId || customers.length === 0 ? {} : null);
  const forBusiness = businessId ?? picked?.businessId;
  const [saved, setSaved] = useState<{
    result: ChatOrderResult;
    summary: string;
  } | null>(null);
  const { data, error } = useQuery({
    queryKey: [
      "sales",
      activeWorkspace?.id,
      "getChatOrderStart",
      contactId,
      forBusiness,
    ],
    queryFn: () =>
      salesQuery<ChatOrderStart>("getChatOrderStart", contactId, forBusiness),
    enabled: picked !== null,
    // The form copies this once; a refresh must not disturb what was typed.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] max-w-2xl flex-col gap-0 p-0"
        // A stray click must not throw a half written order away.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className={cn("border-b px-6 py-4 pr-12", divider)}>
          <DialogTitle>
            {saved
              ? "Order saved"
              : data?.draft
                ? "Check AI order"
                : "New order"}
          </DialogTitle>
          <DialogDescription>
            {saved
              ? `${saved.result.orderNumber} for ${saved.result.customerName}`
              : data?.draft
                ? "The AI wrote this down from the chat. Correct it if needed, then approve it."
                : "The customer and the order are saved together."}
          </DialogDescription>
        </DialogHeader>
        {saved ? (
          <Saved {...saved} chatId={chatId} onClose={onClose} />
        ) : picked === null ? (
          <PickCustomer customers={customers} onPick={setPicked} />
        ) : data ? (
          <OrderForm
            start={{
              ...data,
              customer: {
                ...data.customer,
                name: picked.name || data.customer.name,
                phone: picked.phone || data.customer.phone,
              },
            }}
            contactId={contactId ?? null}
            onCancel={onClose}
            onSaved={(result, summary) => setSaved({ result, summary })}
          />
        ) : (
          <div className="flex justify-center p-10">
            {error ? (
              <p role="alert" className="text-sm">
                {error.message}
              </p>
            ) : (
              <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Who the order is for: a saved customer, or someone new. */
function PickCustomer({
  customers,
  onPick,
}: {
  customers: OrderCustomer[];
  onPick: (picked: {
    businessId?: string;
    name?: string;
    phone?: string;
  }) => void;
}) {
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const digits = query.replace(/\D/g, "");
  const matches = customers.filter(
    (customer) =>
      [customer.name, customer.area, customer.district].some((value) =>
        value?.toLowerCase().includes(query),
      ) ||
      (digits.length >= 3 &&
        customer.phoneRaw?.replace(/\D/g, "").includes(digits)),
  );
  const isPhone = digits.length >= 6 && /^[\d\s+()-]+$/.test(query);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-5">
      <Field label="Who is it for?">
        {(id) => (
          <Input
            id={id}
            type="search"
            autoFocus
            value={q}
            placeholder="Name, phone or area"
            onChange={(event) => setQ(event.target.value)}
          />
        )}
      </Field>
      <Button
        type="button"
        variant="outline"
        className="justify-start"
        onClick={() =>
          onPick(isPhone ? { phone: q.trim() } : { name: q.trim() })
        }
      >
        <Plus />
        <span className="truncate">
          New customer{q.trim() && `: ${q.trim()}`}
        </span>
      </Button>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {matches.slice(0, 30).map((customer) => (
          <li key={customer.id}>
            <button
              type="button"
              onClick={() => onPick({ businessId: customer.id })}
              className="flex w-full flex-wrap items-center justify-between gap-x-3 rounded-md px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-dark-tertiary"
            >
              <span className="font-medium">{customer.name}</span>
              <span className={muted}>
                {[
                  customer.phoneRaw,
                  [...new Set([customer.area, customer.district])]
                    .filter(Boolean)
                    .join(", "),
                ]
                  .filter(Boolean)
                  .join(" | ")}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {matches.length > 30 && (
        <p className={muted}>
          {matches.length - 30} more. Search to find them.
        </p>
      )}
    </div>
  );
}

const today = () => new Date().toLocaleDateString("en-CA");

function OrderForm({
  start: loaded,
  contactId,
  onCancel,
  onSaved,
}: {
  start: ChatOrderStart;
  contactId: string | null;
  onCancel: () => void;
  onSaved: (result: ChatOrderResult, summary: string) => void;
}) {
  const { can } = useWorkspace();
  const queryClient = useQueryClient();
  // Kept as opened: a change by the customer must not pass as read.
  const [start] = useState(loaded);
  const { customer: known, draft } = start;
  const [orderId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(
    known.businessId ? known.name : (draft?.customerName ?? known.name),
  );
  const [phone, setPhone] = useState(draft?.phone ?? known.phone ?? "");
  const [type, setType] = useState(known.type);
  const { fulfilments } =
    BUSINESS_TYPES[start.settings.businessType ?? "general"];
  const [fulfilment, setFulfilment] = useState(
    () =>
      fulfilments.find((way) => way === draft?.fulfilment) ??
      fulfilments.find((way) => way === start.lastOrder?.fulfilment) ??
      fulfilments[0],
  );
  const [tableName, setTableName] = useState(draft?.tableName ?? "");
  const [address, setAddress] = useState(draft?.address ?? known.address ?? "");
  const [pin, setPin] = useState<Pin | null>(null);
  const [saveAddress, setSaveAddress] = useState(false);
  const [lines, setLines] = useState<OrderLine[]>(
    () => draft?.items.map(fromDraftItem) ?? [],
  );
  const [fee, setFee] = useState(
    draft?.deliveryFeeBdt != null ? String(draft.deliveryFeeBdt) : "",
  );
  const [day, setDay] = useState(today);
  const [note, setNote] = useState(draft?.note ?? "");
  /** Null: as soon as possible. */
  const [needed, setNeeded] = useState<NeededDraft | null>(() =>
    draft?.neededAt ? toNeededDraft(draft.neededAt) : null,
  );
  const [payment, setPayment] = useState<PaymentDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The lines refused for lack of stock; sent again unchanged, they pass. */
  const [shortLines, setShortLines] = useState<OrderLine[] | null>(null);
  /** Being rejected once it is text. */
  const [reason, setReason] = useState<string | null>(null);

  const delivery = fulfilment === "delivery";
  const movedAway =
    delivery &&
    known.address !== null &&
    address.trim() !== "" &&
    address.trim() !== known.address;

  const reject = async () => {
    if (!draft || busy) return;
    setBusy(true);
    const result = await rejectOrderDraft(draft.id, reason?.trim());
    setBusy(false);
    if (result.error) {
      setProblem(result.error);
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["sales"] });
    toast.success("Order rejected. Tell the customer in the chat.");
    onCancel();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = orderProblem({
      lines,
      fee,
      fulfilment,
      tableName,
      name,
      phone,
      address,
      neededDay: needed && needed.day,
      paid: payment?.amount ?? "",
    });
    setProblem(found);
    if (found) return;

    const paidBdt = amount(payment?.amount ?? "") ?? 0;
    const input: ChatOrderInput = {
      id: orderId,
      contactId,
      ...(!contactId && {
        businessId: known.businessId ?? undefined,
        // Noon there, so that the day is the same in every time zone nearby.
        orderedAt:
          day && day !== today()
            ? new Date(`${day}T12:00:00`).toISOString()
            : undefined,
      }),
      customer: { name: name.trim(), phone: phone.trim() || undefined, type },
      fulfilment,
      items: lines.map((line) => ({
        productId: line.productId,
        sourceProductName: line.name.trim(),
        quantity: amount(line.quantity) ?? 0,
        unitPriceBdt: amount(line.price) ?? 0,
        choices: line.choices,
        note: line.note?.trim() || undefined,
      })),
      note: note.trim() || undefined,
      neededAt: (needed && fromNeededDraft(needed)) ?? undefined,
      allowShort: shortLines === lines,
      draft: draft ? { id: draft.id, revision: draft.revision } : undefined,
      ...(payment &&
        paidBdt > 0 && {
          payment: {
            amountBdt: paidBdt,
            method: payment.method,
            reference:
              payment.method === "cash"
                ? undefined
                : payment.reference.trim() || undefined,
          },
        }),
      ...(fulfilment === "dine_in" && { tableName: tableName.trim() }),
      ...(delivery && {
        address: address.trim(),
        pin:
          pin && (!movedAway || saveAddress)
            ? {
                latitude: pin.latitude,
                longitude: pin.longitude,
                area: pin.area,
              }
            : undefined,
        saveAddress: movedAway && saveAddress,
        deliveryFeeBdt: amount(fee) ?? 0,
      }),
    };
    setBusy(true);
    const result = await createChatOrder(input);
    setBusy(false);
    if (result.error || !result.orderNumber) {
      setShortLines(result.short ? lines : null);
      setProblem(result.error ?? "The order was not saved. Please try again.");
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["sales"] });
    onSaved(
      result as ChatOrderResult,
      orderSummary({
        ...input,
        phone: input.customer.phone,
        paidBdt,
        bkashNumber: start.settings.bkashNumber,
        orderNumber: result.orderNumber,
        totalBdt: result.totalBdt ?? orderTotal(lines, delivery ? fee : ""),
      }),
    );
  };

  return (
    <form
      onSubmit={submit}
      onChange={() => setProblem(null)}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
        {draft && <DraftNotice draft={draft} products={start.products} />}
        <Items
          products={start.products}
          lines={lines}
          onChange={setLines}
          onRepeat={
            start.lastOrder && lines.length === 0
              ? () => {
                  const last = start.lastOrder;
                  if (!last) return;
                  setLines(last.items.map(fromItem));
                  setFee(
                    last.deliveryFeeBdt ? String(last.deliveryFeeBdt) : "",
                  );
                }
              : undefined
          }
        />

        <Group title="Customer">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              {(id) => (
                <Input
                  id={id}
                  value={name}
                  // A saved customer is renamed on their own page.
                  disabled={known.businessId !== null}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
            <Field label="Phone">
              {(id) => (
                <Input
                  id={id}
                  type="tel"
                  value={phone}
                  placeholder="01XXXXXXXXX"
                  onChange={(event) => setPhone(event.target.value)}
                />
              )}
            </Field>
          </div>
          {known.businessId === null && (
            <Segments
              label="Customer type"
              value={type}
              options={[
                { value: "person", label: "Person" },
                { value: "business", label: "Business" },
              ]}
              onChange={setType}
            />
          )}
        </Group>

        <Group title="How they get it">
          <Segments
            label="How they get it"
            value={fulfilment}
            options={fulfilments.map((value) => ({
              value,
              label: FULFILMENT_LABELS[value],
            }))}
            onChange={setFulfilment}
          />
          {fulfilment === "dine_in" && (
            <Field label="Table">
              {(id) => (
                <Input
                  id={id}
                  className="sm:w-40"
                  value={tableName}
                  maxLength={60}
                  onChange={(event) => setTableName(event.target.value)}
                />
              )}
            </Field>
          )}
          {delivery && (
            <>
              <AddressField
                address={address}
                onAddress={setAddress}
                pin={pin}
                onPin={setPin}
                savedPin={known.hasPin && !movedAway}
                forThisOrderOnly={movedAway && !saveAddress}
              />
              {movedAway && can("can_edit_customers") && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    className="border-gray-400 dark:border-gray-500"
                    checked={saveAddress}
                    onCheckedChange={(checked) =>
                      setSaveAddress(checked === true)
                    }
                  />
                  Use this as the customer's address from now on
                </label>
              )}
              <Field label="Delivery charge (৳)">
                {(id) => (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id={id}
                      inputMode="decimal"
                      className="w-32"
                      value={fee}
                      placeholder="0"
                      onChange={(event) => setFee(event.target.value)}
                    />
                    {start.settings.deliveryFees.map(({ name, priceBdt }) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setFee(String(priceBdt))}
                        className={cn(chip, divider)}
                      >
                        {name}
                        <span className={cn("ml-2 tabular-nums", muted)}>
                          {formatBdt(priceBdt)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </Field>
            </>
          )}
          {!contactId && (
            <Field label="Order date">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  className="sm:w-48"
                  value={day}
                  max={today()}
                  onChange={(event) => setDay(event.target.value)}
                />
              )}
            </Field>
          )}
        </Group>

        <Group title="When it is needed">
          <Segments
            label="When it is needed"
            value={needed ? "day" : "now"}
            options={[
              { value: "now", label: "As soon as possible" },
              { value: "day", label: "On a set day" },
            ]}
            onChange={(value) => {
              setProblem(null);
              setNeeded(
                value === "now" ? null : (needed ?? { day: shopDay(), time: "" }),
              );
            }}
          />
          {needed && <NeededFields value={needed} onChange={setNeeded} />}
          <Field label="Note (optional, also in the summary)">
            {(id) => (
              <Textarea
                id={id}
                rows={2}
                value={note}
                maxLength={2000}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </Group>

        {can("can_take_payments") && (
        <Group title="Payment">
          {payment ? (
            <>
              <PaymentFields
                value={payment}
                onChange={(value) => {
                  setProblem(null);
                  setPayment(value);
                }}
                amountLabel="Money received (৳)"
                fullAmount={orderTotal(lines, delivery ? fee : "")}
                courier={false}
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setPayment(null)}
              >
                Remove payment
              </Button>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className={muted}>Nothing received yet.</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setPayment({ amount: "", method: "bkash", reference: "" })
                }
              >
                Add advance or full payment
              </Button>
            </div>
          )}
        </Group>
        )}
      </div>

      <div className={cn("space-y-3 border-t px-6 py-4", divider)}>
        {problem && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {problem}
          </p>
        )}
        {draft && reason !== null && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-1">
              <Field label="Why reject it? (only your team sees this)">
                {(id) => (
                  <Input
                    id={id}
                    autoFocus
                    value={reason}
                    maxLength={500}
                    onChange={(event) => setReason(event.target.value)}
                    onKeyDown={(event) => {
                      // Enter must not approve what is being rejected.
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      void reject();
                    }}
                  />
                )}
              </Field>
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setReason(null)}
            >
              Keep it
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={reject}
            >
              Reject order
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            Total{" "}
            <strong className="ml-1 text-lg tabular-nums">
              {formatBdt(orderTotal(lines, delivery ? fee : ""))}
            </strong>
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onCancel}>
              {draft ? "Close" : "Cancel"}
            </Button>
            {draft && reason === null && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setReason("")}
              >
                Reject
              </Button>
            )}
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}{" "}
              {`${draft ? "Approve" : "Save"} ${shortLines === lines ? "anyway" : "order"}`}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

/** What the member should look at before approving. */
function DraftNotice({
  draft,
  products,
}: {
  draft: OrderDraft;
  products: ChatOrderStart["products"];
}) {
  const soldOut = draft.items.filter(
    (item) => !products.some((p) => p.id === item.productId && !isSoldOut(p)),
  );
  const tooFew = findShort(products, draft.items).filter((p) => !isSoldOut(p));
  const facts = [
    draft.gaps.length > 0 &&
      `The customer has not said: ${draft.gaps.map(gapLabel).join(", ")}.`,
    draft.fulfilment === "delivery" &&
      draft.deliveryFeeBdt === null &&
      "Set the delivery charge. The AI did not know it.",
    draft.paymentClaim &&
      `The customer says they paid: “${draft.paymentClaim}”. Check it before you add a payment.`,
    soldOut.length > 0 &&
      `No longer available: ${soldOut.map((item) => item.sourceProductName).join(", ")}.`,
    tooFew.length > 0 &&
      `Not enough in stock: ${tooFew.map((p) => `${p.name} (${p.stockQty} left)`).join(", ")}.`,
  ].filter((fact) => typeof fact === "string");
  if (facts.length === 0) return null;
  return (
    <div className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <Bot className="h-5 w-5 shrink-0" aria-hidden="true" />
      <ul className="min-w-0 space-y-1 break-words">
        {facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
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

function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("inline-flex rounded-lg border p-1", divider)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-md px-4 py-1.5 text-sm font-medium",
            option.value === value
              ? "brand-fill text-white"
              : "text-gray-600 hover:text-gray-900 dark:text-dark-text-secondary dark:hover:text-white",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ── Items ───────────────────────────────────────────────────────────────────

const SHOWN_PRODUCTS = 12;

function Items({
  products,
  lines,
  onChange,
  onRepeat,
}: {
  products: ChatOrderStart["products"];
  lines: OrderLine[];
  onChange: (lines: OrderLine[]) => void;
  onRepeat?: () => void;
}) {
  const [q, setQ] = useState("");
  const [section, setSection] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<(typeof products)[number] | null>(
    null,
  );
  const query = q.trim().toLowerCase();
  const sections = [...new Set(products.flatMap((p) => p.category ?? []))];
  // A search looks through every section.
  const matches = products.filter((p) =>
    query
      ? p.name.toLowerCase().includes(query)
      : section === null || p.category === section,
  );
  const quantityOf = (line: OrderLine, quantity: string) =>
    onChange(
      lines.map((l) =>
        l === line
          ? withQuantity(
              l,
              quantity,
              products.find((p) => p.id === l.productId),
            )
          : l,
      ),
    );
  const edit = (line: OrderLine, change: Partial<OrderLine>) =>
    onChange(lines.map((l) => (l === line ? { ...l, ...change } : l)));
  const step = (line: OrderLine, by: number) =>
    quantityOf(line, String(Math.max(1, (amount(line.quantity) ?? 0) + by)));

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Items</h3>
        {onRepeat && (
          <Button type="button" size="sm" variant="outline" onClick={onRepeat}>
            Same as last time
          </Button>
        )}
      </div>
      {products.length > SHOWN_PRODUCTS && (
        <Input
          type="search"
          value={q}
          placeholder="Search products"
          aria-label="Search products"
          onChange={(event) => setQ(event.target.value)}
        />
      )}
      {products.length > SHOWN_PRODUCTS && sections.length > 1 && (
        <div
          role="group"
          aria-label="Sections"
          className="flex flex-wrap gap-1"
        >
          {[null, ...sections].map((name) => (
            <button
              key={name ?? ""}
              type="button"
              aria-pressed={section === name}
              onClick={() => {
                setSection(name);
                setQ("");
              }}
              className={cn(
                "rounded-full px-3 py-1 text-sm",
                section === name
                  ? "bg-brand-100 font-medium text-brand-800 dark:bg-brand-500/20 dark:text-brand-200"
                  : "text-gray-600 hover:text-gray-900 dark:text-dark-text-secondary dark:hover:text-white",
              )}
            >
              {name ?? "All"}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {matches.slice(0, SHOWN_PRODUCTS).map((product) => (
          <button
            key={product.id}
            type="button"
            disabled={isSoldOut(product)}
            onClick={() =>
              product.options.length > 0
                ? setChoosing(product)
                : onChange(addProduct(lines, product))
            }
            className={cn(
              chip,
              divider,
              "inline-flex items-center disabled:pointer-events-none disabled:opacity-60",
            )}
          >
            {product.imageUrl && (
              <ProductThumb url={product.imageUrl} className="mr-2 size-8" />
            )}
            {product.name}
            <span className={cn("ml-2 tabular-nums", muted)}>
              {isSoldOut(product)
                ? "sold out"
                : product.priceBdt === null
                  ? "no price"
                  : formatBdt(product.priceBdt)}
              {!isSoldOut(product) && product.unit && ` / ${product.unit}`}
              {!isSoldOut(product) &&
                product.stockQty !== null &&
                `, ${product.stockQty} left`}
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            onChange([...lines, newLine({ name: q.trim() })]);
            setQ("");
          }}
          className={cn(
            "rounded-lg border border-dashed px-3 py-1.5 text-sm hover:border-brand-500",
            divider,
          )}
        >
          + Other item
        </button>
      </div>
      {matches.length > SHOWN_PRODUCTS && (
        <p className={muted}>
          {matches.length - SHOWN_PRODUCTS} more. Search to find them.
        </p>
      )}

      {choosing && (
        <ChoicePicker
          key={choosing.id}
          product={choosing}
          onAdd={(choices) => {
            onChange(addProduct(lines, choosing, choices));
            setChoosing(null);
          }}
          onCancel={() => setChoosing(null)}
        />
      )}

      {lines.length > 0 && (
        <ul className={cn("divide-y rounded-lg border", divider)}>
          {lines.map((line) => (
            <li
              key={line.key}
              className={cn(
                "flex flex-wrap items-center gap-2 px-3 py-2",
                divider,
              )}
            >
              {line.productId ? (
                <span className="min-w-32 flex-1 text-sm">{line.name}</span>
              ) : (
                <Input
                  className="min-w-32 flex-1"
                  value={line.name}
                  placeholder="Item name"
                  aria-label="Item name"
                  maxLength={500}
                  onChange={(event) => edit(line, { name: event.target.value })}
                />
              )}
              <div className="flex items-center">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`One less ${line.name}`}
                  onClick={() => step(line, -1)}
                >
                  <Minus />
                </Button>
                <Input
                  className="w-16 text-center tabular-nums"
                  inputMode="decimal"
                  aria-label={`Quantity of ${line.name || "item"}`}
                  value={line.quantity}
                  onChange={(event) => quantityOf(line, event.target.value)}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`One more ${line.name}`}
                  onClick={() => step(line, 1)}
                >
                  <Plus />
                </Button>
              </div>
              <div className="flex items-center gap-1 text-sm">
                ৳
                <Input
                  className="w-24 text-right tabular-nums"
                  inputMode="decimal"
                  placeholder="Price"
                  aria-label={`Price of ${line.name || "item"}`}
                  value={line.price}
                  onChange={(event) =>
                    edit(line, { price: event.target.value })
                  }
                />
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Remove ${line.name || "item"}`}
                onClick={() => onChange(lines.filter((l) => l !== line))}
              >
                <X />
              </Button>
              {line.note === null ? (
                <button
                  type="button"
                  aria-label={`Add a note to ${line.name || "item"}`}
                  onClick={() => edit(line, { note: "" })}
                  className="basis-full text-left text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
                >
                  Add a note for this item
                </button>
              ) : (
                <Input
                  className="basis-full"
                  value={line.note}
                  maxLength={300}
                  placeholder="Less spicy, text on the cake, gift wrap"
                  aria-label={`Note for ${line.name || "item"}`}
                  onChange={(event) => edit(line, { note: event.target.value })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── Address ─────────────────────────────────────────────────────────────────

interface Pin {
  latitude: number;
  longitude: number;
  area?: string;
  label: string;
}

function AddressField({
  address,
  onAddress,
  pin,
  onPin,
  savedPin,
  forThisOrderOnly,
}: {
  address: string;
  onAddress: (address: string) => void;
  pin: Pin | null;
  onPin: (pin: Pin | null) => void;
  savedPin: boolean;
  /** Not kept as the customer's own, so it gets no pin either. */
  forThisOrderOnly: boolean;
}) {
  const { activeWorkspace } = useWorkspace();
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState(false);
  const [paste, setPaste] = useState<string | null>(null);
  const pasted = paste === null ? null : parsePin(paste);
  useEffect(() => {
    if (!typed) return;
    const timer = setTimeout(() => setQuery(address.trim()), 400);
    return () => clearTimeout(timer);
  }, [address, typed]);
  const { data: places = [] } = useQuery({
    queryKey: ["address-suggestions", activeWorkspace?.id, query],
    queryFn: () => searchOrderAddress(query),
    enabled: query.length >= 4 && !pin && !forThisOrderOnly,
    staleTime: 60_000,
  });
  const choose = (place: AutocompleteSuggestion) =>
    onPin({
      latitude: place.latitude,
      longitude: place.longitude,
      area: place.area || undefined,
      label: place.formatted,
    });

  return (
    <div className="space-y-2">
      <Field label="Address">
        {(id) => (
          <Textarea
            id={id}
            rows={2}
            value={address}
            maxLength={2000}
            placeholder="House, road, area"
            onChange={(event) => {
              setTyped(true);
              onAddress(event.target.value);
            }}
          />
        )}
      </Field>
      {forThisOrderOnly ? (
        <p className={muted}>
          For this order only. The customer's own address and map pin stay as
          they are.
        </p>
      ) : pin ? (
        <p className="flex items-center gap-2 text-sm">
          <MapPin className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
          <span className="min-w-0 flex-1 truncate">Map pin: {pin.label}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onPin(null)}
          >
            Remove pin
          </Button>
        </p>
      ) : (
        <>
          {places.length > 0 && (
            <div>
              <p className={muted}>Pick the nearest place for the map pin:</p>
              <ul className="mt-1">
                {places.slice(0, 5).map((place) => (
                  <li
                    key={`${place.provider}-${place.placeId ?? place.formatted}`}
                  >
                    <button
                      type="button"
                      onClick={() => choose(place)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-100 dark:hover:bg-dark-tertiary"
                    >
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      {place.formatted}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {paste === null ? (
            <p className={muted}>
              {savedPin
                ? "This address already has a map pin. "
                : "Without a pin, we look the address up on the map. "}
              <button
                type="button"
                className="font-medium text-brand-700 underline dark:text-brand-400"
                onClick={() => setPaste("")}
              >
                Paste a location
              </button>
            </p>
          ) : (
            <Field label="Coordinates or Google Maps link">
              {(id) => (
                <>
                  <Input
                    id={id}
                    value={paste}
                    placeholder="23.8069, 90.3687"
                    onChange={(event) => setPaste(event.target.value)}
                  />
                  {pasted ? (
                    // Confirmed by hand: half typed coordinates parse too.
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      onClick={() => {
                        onPin({
                          ...pasted,
                          label: `${pasted.latitude}, ${pasted.longitude}`,
                        });
                        setPaste(null);
                      }}
                    >
                      <MapPin /> Use {pasted.latitude}, {pasted.longitude}
                    </Button>
                  ) : (
                    paste.trim() && (
                      <span className={muted}>
                        No coordinates in this. Open a short link in the browser
                        and copy the full address from there.
                      </span>
                    )
                  )}
                </>
              )}
            </Field>
          )}
        </>
      )}
    </div>
  );
}

// ── Saved ───────────────────────────────────────────────────────────────────

function Saved({
  result,
  summary,
  chatId,
  onClose,
}: {
  result: ChatOrderResult;
  summary: string;
  chatId?: string | null;
  onClose: () => void;
}) {
  const insert = useComposerInsert((state) => state.insert);
  const [text, setText] = useState(summary);
  const facts = [
    result.customerCreated ? "New customer saved" : "Saved under this customer",
    result.onMap
      ? "The customer is on the map"
      : "No map pin yet. Add one on the customer's page.",
  ];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Summary copied.");
      onClose();
    } catch {
      toast.error("Could not copy. Select the text and copy it yourself.");
    }
  };

  return (
    <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <ul className="space-y-1 text-sm">
          {facts.map((fact) => (
            <li key={fact} className="flex items-center gap-2">
              <Check className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
              {fact}
            </li>
          ))}
        </ul>
        <Field label="Summary for the customer">
          {(id) => (
            <Textarea
              id={id}
              rows={11}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
      </div>
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 border-t px-6 py-4",
          divider,
        )}
      >
        <Button asChild variant="ghost">
          <Link to={salesPath(`/dashboard/orders/${result.orderId}`)}>
            Open order
          </Link>
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {chatId ? (
            <Button
              onClick={() => {
                insert(chatId, text);
                onClose();
                // Still waiting: another member's chat shows no message box.
                setTimeout(() => {
                  if (useComposerInsert.getState().pending) {
                    toast.info("Take over this chat to send the summary.");
                  }
                }, 300);
              }}
            >
              Put in message box
            </Button>
          ) : (
            <Button onClick={copy}>Copy summary</Button>
          )}
        </div>
      </div>
    </>
  );
}
