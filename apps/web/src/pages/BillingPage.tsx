import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Building2,
  CreditCard,
  Loader2,
  LockKeyhole,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  CycleToggle,
  LIMIT_KEYS,
  PlanCards,
  planPrice,
} from "../components/billing/PlanCards";
import { StateBadge, TestBadge } from "../components/billing/StateBadge";
import { Button } from "../components/ui/button";
import { ChoiceField } from "../components/ui/choice-field";
import { Input } from "../components/ui/input";
import { useWorkspace } from "../contexts/workspace-context";
import {
  type BillingCycle,
  type BillingOverview,
  billingApi,
  formatBdt,
  formatDay,
  LIMIT_LABELS,
  type ManualMethod,
  METHOD_LABELS,
  type Plan,
} from "../lib/api/billing";

const MANUAL_METHODS: ManualMethod[] = [
  "bkash",
  "nagad",
  "rocket",
  "bank",
  "cash",
];
const card = "glass-card rounded-2xl border p-5 sm:p-6";
const muted = "text-slate-600 dark:text-dark-text-secondary";

export function BillingPage() {
  const { activeWorkspace } = useWorkspace();
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ["billing", activeWorkspace?.id, "overview"],
    queryFn: billingApi.overview,
    enabled: Boolean(activeWorkspace),
    staleTime: 0,
  });

  return (
    <div className="h-full overflow-y-auto brand-canvas">
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">
            Plan & billing
          </h1>
          <p className={`mt-1 text-sm ${muted}`}>
            {activeWorkspace?.name}: plan, usage and payments.
          </p>
        </header>
        {isLoading && (
          <Loader2
            className="mx-auto my-20 h-7 w-7 animate-spin"
            aria-label="Loading"
          />
        )}
        {error && !data && (
          <div className={card} role="alert">
            <p className="text-sm">{error.message}</p>
            <Button
              className="mt-3"
              variant="outline"
              onClick={() => void refetch()}
            >
              Try again
            </Button>
          </div>
        )}
        {data && <Overview data={data} />}
      </div>
    </div>
  );
}

function Overview({ data }: { data: BillingOverview }) {
  const { subscription, usage, plans, payments } = data;
  // Kept in the address, so the pricing page can link here and Back works.
  const [params, setParams] = useSearchParams();
  const [cycle, setCycle] = useState<BillingCycle>(
    params.get("cycle") === "yearly" ? "yearly" : subscription.billingCycle,
  );
  const unpaid = subscription.state === "unpaid";
  const plan = plans.find((candidate) => candidate.code === params.get("plan"));

  if (plan) {
    return (
      <CheckoutPanel
        plan={plan}
        cycle={cycle}
        data={data}
        onCycle={setCycle}
        onBack={() => setParams({})}
      />
    );
  }

  return (
    <>
      <section className={card}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-semibold">
            {unpaid ? "This workspace" : subscription.planName}
          </h2>
          <StateBadge state={subscription.state} />
          <span className={`text-sm ${muted}`}>
            {unpaid
              ? "Your account has used its free trial. Choose a plan to start."
              : `${
                  Date.parse(subscription.currentPeriodEnd) > Date.now()
                    ? "Runs until"
                    : "Ended on"
                } ${formatDay(subscription.currentPeriodEnd)}`}
          </span>
        </div>
        {!unpaid && (
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {LIMIT_KEYS.map((key) => (
              <Usage
                key={key}
                label={LIMIT_LABELS[key]}
                used={usage[key]}
                limit={subscription.limits[key]}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Choose a plan</h2>
          <CycleToggle value={cycle} plans={plans} onChange={setCycle} />
        </div>
        <PlanCards
          plans={plans}
          cycle={cycle}
          currentCode={unpaid ? undefined : subscription.planCode}
          action={(item) => (
            <Button
              className="h-11 w-full rounded-xl text-base"
              variant={item.isFeatured ? "default" : "outline"}
              onClick={() => setParams({ plan: item.code, cycle })}
            >
              {unpaid || item.code !== subscription.planCode
                ? `Choose ${item.name}`
                : subscription.state === "trialing"
                  ? `Keep ${item.name}`
                  : `Renew ${item.name}`}
            </Button>
          )}
        />
      </section>

      <section className={card}>
        <h2 className="text-xl font-semibold">Payments</h2>
        {payments.length === 0 ? (
          <p className={`mt-2 text-sm ${muted}`}>
            No payments yet. Choose a plan above to make the first one.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className={muted}>
                <tr>
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">Plan</th>
                  <th className="py-2 pr-4 font-medium">Amount</th>
                  <th className="py-2 pr-4 font-medium">Method</th>
                  <th className="py-2 pr-4 font-medium">Transaction</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => (
                  <tr
                    key={payment.id}
                    className="border-t border-brand-700/10 align-top dark:border-white/10"
                  >
                    <td className="whitespace-nowrap py-3 pr-4">
                      {formatDay(payment.createdAt)}
                    </td>
                    <td className="py-3 pr-4">
                      {plans.find((p) => p.code === payment.planCode)?.name ??
                        payment.planCode}{" "}
                      ({payment.billingCycle})
                    </td>
                    <td className="py-3 pr-4 tabular-nums">
                      {formatBdt(payment.amountBdt)}
                    </td>
                    <td className="py-3 pr-4">
                      {METHOD_LABELS[payment.method]}
                    </td>
                    <td className="break-all py-3 pr-4">{payment.reference}</td>
                    <td className="py-3">
                      <span className="flex flex-wrap gap-1.5">
                        <StateBadge state={payment.status} />
                        {payment.isTest && <TestBadge />}
                      </span>
                      {payment.reviewNote && (
                        <p className={`mt-1 text-xs ${muted}`}>
                          {payment.reviewNote}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Usage({
  label,
  used,
  limit,
}: {
  label: string;
  used: number;
  limit: number | null;
}) {
  const percent = limit ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div>
      <p className={`text-sm ${muted}`}>{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">
        {used.toLocaleString("en-US")}
        <span className={`text-sm font-normal ${muted}`}>
          {" "}
          / {limit === null ? "unlimited" : limit.toLocaleString("en-US")}
        </span>
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-700/12 dark:bg-white/10">
        <div
          className={`h-full rounded-full transition-[width] duration-700 ${percent >= 90 ? "bg-red-500" : "bg-brand-600"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

/** One plan, its price and the ways to pay for it. */
function CheckoutPanel({
  plan,
  cycle,
  data,
  onCycle,
  onBack,
}: {
  plan: Plan;
  cycle: BillingCycle;
  data: BillingOverview;
  onCycle: (cycle: BillingCycle) => void;
  onBack: () => void;
}) {
  const online = data.onlinePayment !== "off";
  const [way, setWay] = useState<"online" | "manual">(
    online ? "online" : "manual",
  );
  const { subscription } = data;
  const running = Date.parse(subscription.currentPeriodEnd) > Date.now();
  const note =
    subscription.state === "trialing"
      ? "The paid period starts when the payment is confirmed. Trial days that are left are not added to it."
      : running && plan.code === subscription.planCode
        ? `Added after ${formatDay(subscription.currentPeriodEnd)}, so you lose no days.`
        : running
          ? "The value of your remaining days moves to the new plan as extra time."
          : null;

  return (
    <>
      <Button variant="ghost" className="-ml-3" onClick={onBack}>
        <ArrowLeft /> All plans
      </Button>
      <div className="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section className={`${card} order-2 lg:order-1`}>
          <h2 className="text-xl font-semibold">How would you like to pay?</h2>
          {online && data.manualPayments && (
            <fieldset className="mt-4 grid gap-3 sm:grid-cols-2">
              <legend className="sr-only">Way to pay</legend>
              {(
                [
                  [
                    "online",
                    CreditCard,
                    "Pay online",
                    "bKash, Rocket, card and more. Starts at once.",
                  ],
                  [
                    "manual",
                    Building2,
                    "Pay by hand",
                    "Send money yourself. Starts after we check it.",
                  ],
                ] as const
              ).map(([value, Icon, title, hint]) => (
                <label
                  key={value}
                  className="flex cursor-pointer gap-3 rounded-xl border border-brand-700/20 p-4 transition-colors has-checked:border-brand-600 has-checked:bg-brand-600/10 has-focus-visible:ring-2 has-focus-visible:ring-brand-600 dark:border-white/15 dark:has-checked:border-brand-300 dark:has-checked:bg-brand-400/15"
                >
                  <input
                    type="radio"
                    name="way"
                    value={value}
                    checked={way === value}
                    onChange={() => setWay(value)}
                    className="sr-only"
                  />
                  <Icon
                    className="mt-0.5 h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300"
                    aria-hidden="true"
                  />
                  <span>
                    <span className="block font-semibold">{title}</span>
                    <span className={`text-sm ${muted}`}>{hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="mt-6">
            {way === "online" && online ? (
              <OnlinePayment plan={plan} cycle={cycle} data={data} />
            ) : data.manualPayments ? (
              <ManualPayment
                plan={plan}
                cycle={cycle}
                instructions={data.paymentInstructions}
                onDone={onBack}
              />
            ) : (
              <p className={muted}>
                Payment is switched off at the moment. Please contact support.
              </p>
            )}
          </div>
        </section>

        <aside className={`${card} order-1 lg:order-2`}>
          <h2 className="text-xl font-semibold">{plan.name}</h2>
          <p className={`mt-1 text-sm ${muted}`}>{plan.description}</p>
          <div className="mt-4 text-sm">
            <CycleToggle value={cycle} plans={[plan]} onChange={onCycle} />
          </div>
          <dl className="mt-5 flex items-baseline justify-between gap-3 border-t border-brand-700/10 pt-4 dark:border-white/10">
            <dt>
              {cycle === "yearly"
                ? "Total for one year"
                : "Total for one month"}
            </dt>
            <dd className="text-3xl font-semibold tabular-nums">
              {formatBdt(planPrice(plan, cycle))}
            </dd>
          </dl>
          {note && <p className={`mt-3 text-sm ${muted}`}>{note}</p>}
          <p className={`mt-3 text-sm ${muted}`}>
            One payment. It does not repeat on its own.
          </p>
        </aside>
      </div>
    </>
  );
}

function OnlinePayment({
  plan,
  cycle,
  data,
}: {
  plan: Plan;
  cycle: BillingCycle;
  data: BillingOverview;
}) {
  const [phone, setPhone] = useState("");
  const start = useMutation({
    mutationFn: billingApi.startCheckout,
    onSuccess: ({ paymentUrl }) => window.location.assign(paymentUrl),
  });
  // Stay busy after success too, while the browser leaves for PayStation.
  const busy = start.isPending || start.isSuccess;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    start.mutate({ planCode: plan.code, billingCycle: cycle, phone });
  };
  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {data.onlinePayment === "sandbox" && (
        <p className="rounded-xl bg-marigold-300/35 px-4 py-3 text-sm dark:bg-marigold-400/15">
          <strong>Test mode.</strong> No real money moves. Use only the test
          card or wallet numbers from PayStation, never your own.
        </p>
      )}
      <label className="block font-medium">
        Your mobile number
        <Input
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          placeholder="01712345678"
          pattern="(\+?88)?[\s\-]?0[\s\-]?1[3-9][\d\s\-]{8,12}"
          title="An 11-digit Bangladeshi mobile number, like 01712345678"
          className="mt-1.5 h-12 rounded-xl text-base"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        <span className={`mt-1.5 block text-sm font-normal ${muted}`}>
          PayStation asks for a number with every payment.
        </span>
      </label>
      {start.error && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
        >
          {start.error.message}
        </p>
      )}
      <Button
        type="submit"
        disabled={busy}
        className="h-12 w-full rounded-xl text-base font-semibold"
      >
        {busy ? (
          <>
            <Loader2 className="animate-spin" /> Opening PayStation…
          </>
        ) : (
          `Pay ${formatBdt(planPrice(plan, cycle))} with PayStation`
        )}
      </Button>
      <p className={`flex gap-2 text-sm ${muted}`}>
        <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          You choose a mobile wallet, a card or internet banking on PayStation's
          own page, then come back here.
          {data.customerPaysCharge &&
            " PayStation adds its charge to the amount."}
        </span>
      </p>
    </form>
  );
}

function ManualPayment({
  plan,
  cycle,
  instructions,
  onDone,
}: {
  plan: Plan;
  cycle: BillingCycle;
  instructions: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<ManualMethod>("bkash");
  const [reference, setReference] = useState("");
  const [payerNote, setPayerNote] = useState("");
  const submit = useMutation({
    mutationFn: billingApi.submitPayment,
    onSuccess: () => {
      toast.success("Payment sent. Your plan updates once it is checked.");
      void queryClient.invalidateQueries({ queryKey: ["billing"] });
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit.mutate({
      planCode: plan.code,
      billingCycle: cycle,
      method,
      reference: reference.trim(),
      payerNote: payerNote.trim() || undefined,
    });
  };

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="rounded-xl bg-brand-600/10 px-4 py-3 dark:bg-brand-400/10">
        <p className="font-semibold">
          Send {formatBdt(planPrice(plan, cycle))}
        </p>
        <p className="mt-1 whitespace-pre-line text-sm">
          {instructions ||
            "Payment details are not published yet. Contact support before you pay."}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoiceField
          label="Paid with"
          value={method}
          onChange={setMethod}
          options={MANUAL_METHODS.map((value) => ({
            value,
            label: METHOD_LABELS[value],
          }))}
        />
        <label className="text-sm font-medium">
          Transaction ID
          <Input
            className="mt-1 h-10"
            required
            minLength={4}
            maxLength={100}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </label>
        <label className="text-sm font-medium sm:col-span-2">
          Note (optional)
          <Input
            className="mt-1 h-10"
            maxLength={500}
            value={payerNote}
            onChange={(event) => setPayerNote(event.target.value)}
          />
        </label>
      </div>
      <Button
        type="submit"
        disabled={submit.isPending}
        className="h-12 w-full rounded-xl text-base font-semibold"
      >
        {submit.isPending && <Loader2 className="animate-spin" />}
        Send for approval
      </Button>
    </form>
  );
}
