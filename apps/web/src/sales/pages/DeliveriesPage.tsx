import {
  type Deliveries,
  type DeliveryStop,
  RIDER_STATUS_LABELS,
  type Rider,
} from "@converra/shared";
import { Copy } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import {
  createRiderLink,
  receiveRiderCash,
  saveRider,
  setRiderActive,
} from "../api";
import { useRouter } from "../compat/navigation";
import { salesPath } from "../compat/paths";
import { CourierButton } from "../components/orders/CourierBooking";
import { DeliveryResult } from "../components/orders/DeliveryResult";
import { NeededAt } from "../components/orders/NeededAt";
import { RiderSelect } from "../components/orders/RiderSelect";
import {
  PageHeader,
  useCourierReady,
  useDeliveries,
  WhenLoaded,
} from "./SalesLayout";

const muted = "text-slate-500 dark:text-slate-400";
const card = "rounded-xl border glass-card p-5";
const rows = "divide-y divide-slate-200 dark:divide-slate-800";

export function DeliveriesPage() {
  const deliveries = useDeliveries();
  return (
    <div className="space-y-6">
      <PageHeader title="Deliveries">
        Give open orders to your riders or to Steadfast, and take in the cash
        your riders collected. Orders the courier already has are not listed.
      </PageHeader>
      <WhenLoaded queries={{ deliveries }}>
        {(data) => (
          <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
            <Orders {...data.deliveries} />
            <Riders riders={data.deliveries.riders} />
          </div>
        )}
      </WhenLoaded>
    </div>
  );
}

function Orders({ orders, riders }: Deliveries) {
  const courierReady = useCourierReady();
  const [finishing, setFinishing] = useState<DeliveryStop | null>(null);
  const needy = orders.filter(
    ({ rider }) => !rider || rider.status === "failed",
  );
  const out = orders.filter((order) => !needy.includes(order));
  const list = (stops: DeliveryStop[]) => (
    <ul className={cn(rows, "text-sm")}>
      {stops.map((stop) => (
        <li
          key={stop.id}
          className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3"
        >
          <div className="min-w-0 flex-1 basis-60 space-y-0.5">
            <Link
              to={salesPath(`/dashboard/orders/${stop.id}`)}
              className="break-words font-medium hover:underline"
            >
              {stop.customerName}
            </Link>
            <NeededAt neededAt={stop.neededAt} />
            <p className={cn("break-words", muted)}>
              {[stop.address ?? "No address", stop.phone]
                .filter(Boolean)
                .join(", ")}
            </p>
            <p className="break-words">
              {stop.items
                .map(
                  (item) =>
                    `${item.quantity} x ${item.name}${item.note ? ` (${item.note})` : ""}`,
                )
                .join(", ")}
            </p>
            {stop.note && (
              <p className={cn("break-words", muted)}>Note: {stop.note}</p>
            )}
            {stop.courierUnsure && (
              <p className="font-medium text-amber-700 dark:text-amber-400">
                Steadfast has not answered yet
              </p>
            )}
            {stop.rider?.status === "failed" ? (
              <p className="break-words font-medium text-amber-700 dark:text-amber-400">
                {stop.rider.name} could not deliver it
                {stop.rider.note && `: ${stop.rider.note}`}
              </p>
            ) : (
              stop.rider && (
                <p className="text-brand-700 dark:text-brand-300">
                  {RIDER_STATUS_LABELS[stop.rider.status]}
                </p>
              )
            )}
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <span className="font-semibold tabular-nums">
              {stop.collectBdt === null
                ? "Payment not known"
                : stop.collectBdt > 0
                  ? `Collect ${formatBdt(stop.collectBdt)}`
                  : "Paid"}
            </span>
            {!stop.courierUnsure && (
              <RiderSelect
                orderId={stop.id}
                rider={stop.rider}
                riders={riders}
                label={`Rider for ${stop.customerName}`}
              />
            )}
            {courierReady && needy.includes(stop) && (
              <CourierButton
                order={stop}
                isRetry={stop.courierUnsure}
                variant="outline"
              />
            )}
            {stop.rider && (
              <Button
                size="sm"
                variant="outline"
                aria-label={`Record the delivery to ${stop.customerName}`}
                onClick={() => setFinishing(stop)}
              >
                Record result
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="space-y-6">
      <section className={cn(card, "space-y-2")}>
        <h2 className="font-semibold">To send out ({needy.length})</h2>
        {needy.length === 0 ? (
          <p className={cn("text-sm", muted)}>No delivery is waiting.</p>
        ) : (
          list(needy)
        )}
      </section>
      <section className={cn(card, "space-y-2")}>
        <h2 className="font-semibold">With riders ({out.length})</h2>
        {out.length === 0 ? (
          <p className={cn("text-sm", muted)}>No rider has an order now.</p>
        ) : (
          list(out)
        )}
      </section>
      {finishing && (
        <DeliveryResult stop={finishing} onClose={() => setFinishing(null)} />
      )}
    </div>
  );
}

type Asking = { rider: Rider; what: "cash" | "link" | "archive" };

function Riders({ riders }: { riders: Rider[] }) {
  const { can, activeWorkspace } = useWorkspace();
  const canManage = can("can_manage_connections");
  const router = useRouter();
  const [editing, setEditing] = useState<Rider | "new" | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const active = riders.filter((rider) => rider.isActive);
  const gone = riders.filter((rider) => !rider.isActive);

  const makeLink = async (rider: Rider) => {
    const result = await createRiderLink(rider.id);
    if (result.error || !result.secret) {
      toast.error(result.error ?? "The link was not made. Please try again.");
      return;
    }
    // After the #, so the secret never reaches a server log.
    setLink({
      name: rider.name,
      url: `${window.location.origin}/rider/${activeWorkspace?.id}#${result.secret}`,
    });
    router.refresh();
  };
  const setActive = async (rider: Rider, isActive: boolean) => {
    const result = await setRiderActive(rider.id, isActive);
    if (result.error) toast.error(result.error);
    router.refresh();
  };
  const confirm = async () => {
    if (!asking) return;
    const { rider, what } = asking;
    setBusy(true);
    if (what === "link") await makeLink(rider);
    else if (what === "archive") await setActive(rider, false);
    else {
      const result = await receiveRiderCash(rider.id, rider.cashBdt);
      if (result.error) toast.error(result.error);
      else
        toast.success(
          `${formatBdt(rider.cashBdt)} received from ${rider.name}.`,
        );
      router.refresh();
    }
    setBusy(false);
    setAsking(null);
  };

  return (
    <section className={cn(card, "space-y-3")}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Riders</h2>
        {canManage && (
          <Button size="sm" onClick={() => setEditing("new")}>
            Add rider
          </Button>
        )}
      </div>
      {active.length === 0 && (
        <p className={cn("text-sm", muted)}>
          No riders yet. A rider needs no account: they open their own link on a
          phone.
        </p>
      )}
      <ul className={cn(rows, "text-sm")}>
        {active.map((rider) => (
          <li key={rider.id} className="space-y-2 py-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="break-words font-medium">{rider.name}</p>
                <p className={muted}>
                  {[
                    rider.phone,
                    `${rider.openCount} open`,
                    `${rider.deliveredToday} delivered today`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-semibold tabular-nums">
                  {formatBdt(rider.cashBdt)}
                </p>
                <p className={cn("text-xs", muted)}>cash in hand</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {can("can_take_payments") && rider.cashBdt > 0 && (
                <Button
                  size="sm"
                  aria-label={`Receive cash from ${rider.name}`}
                  onClick={() => setAsking({ rider, what: "cash" })}
                >
                  Receive cash
                </Button>
              )}
              {canManage && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`${rider.hasLink ? "New" : "Make"} link for ${rider.name}`}
                    onClick={() =>
                      rider.hasLink
                        ? setAsking({ rider, what: "link" })
                        : makeLink(rider)
                    }
                  >
                    {rider.hasLink ? "New link" : "Make link"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit ${rider.name}`}
                    onClick={() => setEditing(rider)}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${rider.name}`}
                    onClick={() => setAsking({ rider, what: "archive" })}
                  >
                    Remove
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {canManage && gone.length > 0 && (
        <details className="text-sm">
          <summary className={cn("cursor-pointer", muted)}>
            Removed riders ({gone.length})
          </summary>
          <ul className="mt-2 space-y-1">
            {gone.map((rider) => (
              <li
                key={rider.id}
                className="flex items-center justify-between gap-3"
              >
                {rider.name}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Bring back ${rider.name}`}
                  onClick={() => setActive(rider, true)}
                >
                  Bring back
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {editing && (
        <RiderDialog
          rider={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {link && <LinkDialog {...link} onClose={() => setLink(null)} />}
      <ConfirmationDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        isLoading={busy}
        onConfirm={confirm}
        {...(asking?.what === "cash"
          ? {
              title: `Did ${asking.rider.name} give you ${formatBdt(asking.rider.cashBdt)}?`,
              description:
                "Count it first. It is then no longer listed as cash in the rider's hand.",
              confirmText: "Yes, received",
            }
          : asking?.what === "archive"
            ? {
                title: `Remove ${asking.rider.name}?`,
                description:
                  "Their link stops working. Past deliveries stay as they are.",
                confirmText: "Remove rider",
              }
            : {
                title: `Make a new link for ${asking?.rider.name ?? ""}?`,
                description: "The link they have now stops working.",
                confirmText: "Make new link",
              })}
      />
    </section>
  );
}

function RiderDialog({
  rider,
  onClose,
}: {
  rider: Rider | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(rider?.name ?? "");
  const [phone, setPhone] = useState(rider?.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setProblem("Enter the rider's name.");
      return;
    }
    setBusy(true);
    const result = await saveRider({
      id: rider?.id,
      name: name.trim(),
      phone: phone.trim() || undefined,
    });
    setBusy(false);
    if (result.error) {
      setProblem(result.error);
      return;
    }
    router.refresh();
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{rider ? "Edit rider" : "Add rider"}</DialogTitle>
          <DialogDescription>
            Someone of your own who takes orders to customers.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={submit}
          onChange={() => setProblem(null)}
          noValidate
          className="space-y-4"
        >
          <label className="block text-sm font-medium">
            Name
            <Input
              className="mt-1"
              autoFocus
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="block text-sm font-medium">
            Phone (optional)
            <Input
              className="mt-1"
              type="tel"
              maxLength={60}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          {problem && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {problem}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            Save rider
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({
  name,
  url,
  onClose,
}: {
  name: string;
  url: string;
  onClose: () => void;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied.");
    } catch {
      toast.error("Could not copy. Select the link and copy it.");
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Link for {name}</DialogTitle>
          <DialogDescription>
            Send it only to {name}. Whoever has it sees their deliveries, with
            customers' phone numbers and addresses. It is shown only now.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input
            readOnly
            value={url}
            aria-label={`Link for ${name}`}
            onFocus={(event) => event.target.select()}
          />
          <Button onClick={copy}>
            <Copy /> Copy
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
