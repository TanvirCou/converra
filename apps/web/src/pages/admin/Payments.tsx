import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  CheckoutBadge,
  StateBadge,
  TestBadge,
} from "../../components/billing/StateBadge";
import { Button } from "../../components/ui/button";
import { ChoiceField } from "../../components/ui/choice-field";
import { Input } from "../../components/ui/input";
import {
  type CheckoutStatus,
  formatBdt,
  formatDay,
  METHOD_LABELS,
  type PaymentStatus,
  platformApi,
} from "../../lib/api/billing";
import {
  Empty,
  Failed,
  Loading,
  muted,
  Pager,
  ReasonDialog,
  Table,
  usePlatformMutation,
  useSearch,
} from "./shared";

export function Payments() {
  const [view, setView] = useState<"payments" | "checkouts">("payments");
  return (
    <>
      <fieldset className="glass-card inline-flex rounded-xl border p-1 text-sm">
        <legend className="sr-only">List</legend>
        {(
          [
            ["payments", "Payments"],
            ["checkouts", "Online checkouts"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={view === value}
            onClick={() => setView(value)}
            className={`rounded-lg px-4 py-2 font-semibold ${view === value ? "brand-fill text-white" : "hover:bg-brand-600/10"}`}
          >
            {label}
          </button>
        ))}
      </fieldset>
      {view === "payments" ? <PaymentList /> : <CheckoutList />}
    </>
  );
}

function PaymentList() {
  const [status, setStatus] = useState<PaymentStatus | "all">("all");
  const [page, setPage] = useState(1);
  const { text, setText, term } = useSearch(() => setPage(1));
  const [rejecting, setRejecting] = useState<string | null>(null);
  const { data, error } = useQuery({
    queryKey: ["platform", "payments", status, term, page],
    queryFn: () =>
      platformApi.payments({
        status: status === "all" ? undefined : status,
        q: term,
        page,
      }),
    placeholderData: keepPreviousData,
  });
  const review = usePlatformMutation(
    (input: { id: string; approve: boolean; note?: string }) =>
      platformApi.reviewPayment(input.id, input),
    "Payment reviewed.",
    () => setRejecting(null),
  );

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-44">
          <ChoiceField
            label="Show"
            value={status}
            onChange={(next) => {
              setStatus(next);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All" },
              { value: "pending", label: "To check" },
              { value: "approved", label: "Approved" },
              { value: "rejected", label: "Rejected" },
            ]}
          />
        </div>
        <Input
          type="search"
          className="h-10 min-w-56 max-w-sm flex-1"
          placeholder="Search workspace or transaction ID"
          aria-label="Search payments"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {error && <Failed message={error.message} />}
      {!data && !error && <Loading />}
      {data?.total === 0 && <Empty>No payments here.</Empty>}
      {data && data.total > 0 && (
        <Table
          head={[
            "Date",
            "Workspace",
            "Plan",
            "Amount",
            "Transaction",
            "Status",
          ]}
        >
          {data.payments.map((payment) => (
            <tr key={payment.id}>
              <td className="whitespace-nowrap">
                {formatDay(payment.createdAt)}
              </td>
              <td>
                <p className="font-semibold">{payment.companyName}</p>
                <p className={`text-xs ${muted}`}>{payment.submittedByEmail}</p>
              </td>
              <td>
                {payment.planCode} ({payment.billingCycle})
              </td>
              <td className="tabular-nums">{formatBdt(payment.amountBdt)}</td>
              <td className="break-all">
                {METHOD_LABELS[payment.method]} {payment.reference}
                {payment.payerNote && (
                  <p className={`text-xs ${muted}`}>{payment.payerNote}</p>
                )}
              </td>
              <td>
                {payment.status === "pending" ? (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={review.isPending}
                      onClick={() =>
                        review.mutate({ id: payment.id, approve: true })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={review.isPending}
                      onClick={() => setRejecting(payment.id)}
                    >
                      Reject
                    </Button>
                  </div>
                ) : (
                  <>
                    <span className="flex gap-1.5">
                      <StateBadge state={payment.status} />
                      {payment.isTest && <TestBadge />}
                    </span>
                    {payment.reviewNote && (
                      <p className={`mt-1 text-xs ${muted}`}>
                        {payment.reviewNote}
                      </p>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Pager page={page} total={data?.total ?? 0} onPage={setPage} />
      <ReasonDialog
        open={rejecting !== null}
        title="Reject this payment"
        hint="The workspace owner sees this reason."
        action="Reject payment"
        pending={review.isPending}
        onClose={() => setRejecting(null)}
        onSubmit={(note) =>
          rejecting && review.mutate({ id: rejecting, approve: false, note })
        }
      />
    </>
  );
}

function CheckoutList() {
  const [status, setStatus] = useState<CheckoutStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{
    id: string;
    approve: boolean;
  } | null>(null);
  const { data, error } = useQuery({
    queryKey: ["platform", "checkouts", status, page],
    queryFn: () =>
      platformApi.checkouts({
        status: status === "all" ? undefined : status,
        page,
      }),
    placeholderData: keepPreviousData,
  });
  const check = usePlatformMutation(
    platformApi.checkCheckout,
    "Checked with PayStation.",
  );
  const resolve = usePlatformMutation(
    (input: { id: string; approve: boolean; note: string }) =>
      platformApi.resolveCheckout(input.id, input),
    "Decision saved.",
    () => setDeciding(null),
  );

  return (
    <>
      <p className={`max-w-2xl text-sm ${muted}`}>
        Every visit to PayStation, finished or not. Unfinished ones are checked
        again automatically.
      </p>
      <div className="w-52">
        <ChoiceField
          label="Show"
          value={status}
          onChange={(next) => {
            setStatus(next);
            setPage(1);
          }}
          options={[
            { value: "all", label: "All" },
            { value: "review", label: "Needs a decision" },
            { value: "paid", label: "Paid" },
            { value: "started", label: "Not finished" },
            { value: "failed", label: "Not paid" },
            { value: "expired", label: "Abandoned" },
          ]}
        />
      </div>
      {error && <Failed message={error.message} />}
      {!data && !error && <Loading />}
      {data?.total === 0 && <Empty>No online checkouts here.</Empty>}
      {data && data.total > 0 && (
        <Table head={["Date", "Workspace", "Amount", "Invoice", "Status", ""]}>
          {data.checkouts.map((checkout) => (
            <tr key={checkout.id}>
              <td className="whitespace-nowrap">
                {formatDay(checkout.createdAt)}
              </td>
              <td>
                <p className="font-semibold">{checkout.companyName}</p>
                <p className={`text-xs ${muted}`}>
                  {checkout.submittedByEmail}
                </p>
              </td>
              <td className="tabular-nums">
                {formatBdt(checkout.amountBdt)}
                <p className={`text-xs ${muted}`}>
                  {checkout.planCode} ({checkout.billingCycle})
                </p>
              </td>
              <td className="break-all">
                {checkout.invoice}
                <p className={`text-xs ${muted}`}>
                  {[checkout.paidWith, checkout.transactionId]
                    .filter(Boolean)
                    .join(" ")}
                </p>
              </td>
              <td>
                <span className="flex gap-1.5">
                  <CheckoutBadge status={checkout.status} />
                  {checkout.mode === "sandbox" && <TestBadge />}
                </span>
                {checkout.note && (
                  <p className={`mt-1 text-xs ${muted}`}>{checkout.note}</p>
                )}
              </td>
              <td>
                <div className="flex justify-end gap-2">
                  {checkout.status === "review" ? (
                    <>
                      <Button
                        size="sm"
                        onClick={() =>
                          setDeciding({ id: checkout.id, approve: true })
                        }
                      >
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setDeciding({ id: checkout.id, approve: false })
                        }
                      >
                        Refuse
                      </Button>
                    </>
                  ) : (
                    checkout.status !== "paid" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={check.isPending}
                        onClick={() => check.mutate(checkout.invoice)}
                      >
                        Check again
                      </Button>
                    )
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Pager page={page} total={data?.total ?? 0} onPage={setPage} />
      <ReasonDialog
        open={deciding !== null}
        title={
          deciding?.approve ? "Accept this payment" : "Refuse this payment"
        }
        hint={
          deciding?.approve
            ? "The plan starts for the whole period, whatever amount was received."
            : "The plan does not start. Send any refund from your PayStation account."
        }
        action={deciding?.approve ? "Accept payment" : "Refuse payment"}
        destructive={!deciding?.approve}
        pending={resolve.isPending}
        onClose={() => setDeciding(null)}
        onSubmit={(note) => deciding && resolve.mutate({ ...deciding, note })}
      />
    </>
  );
}
