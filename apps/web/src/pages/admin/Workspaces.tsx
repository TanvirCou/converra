import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { StateBadge, TestBadge } from "../../components/billing/StateBadge";
import { Button } from "../../components/ui/button";
import { ChoiceField } from "../../components/ui/choice-field";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import {
  formatBdt,
  formatDay,
  LIMIT_LABELS,
  METHOD_LABELS,
  type PlanLimits,
  type PlatformCompany,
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
  usePlans,
  usePlatformMutation,
  useSearch,
} from "./shared";

export function Workspaces() {
  const [page, setPage] = useState(1);
  const { text, setText, term } = useSearch(() => setPage(1));
  const [viewing, setViewing] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlatformCompany | null>(null);
  const [suspending, setSuspending] = useState<PlatformCompany | null>(null);
  const { data, error } = useQuery({
    queryKey: ["platform", "companies", term, page],
    queryFn: () => platformApi.companies(term, page),
    placeholderData: keepPreviousData,
  });
  const suspend = usePlatformMutation(
    (input: { id: string; reason: string }) =>
      platformApi.suspend(input.id, input.reason),
    "Workspace suspended.",
    () => setSuspending(null),
  );
  const reactivate = usePlatformMutation(
    platformApi.reactivate,
    "Workspace is open again.",
  );

  return (
    <>
      <Input
        type="search"
        className="h-10 max-w-sm"
        placeholder="Search name or owner email"
        aria-label="Search workspaces"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {error && <Failed message={error.message} />}
      {!data && !error && <Loading />}
      {data?.total === 0 && <Empty>No workspace matches.</Empty>}
      {data && data.total > 0 && (
        <Table head={["Workspace", "Plan", "State", "Ends", "Members", ""]}>
          {data.companies.map((company) => (
            <tr key={company.id}>
              <td>
                <button
                  type="button"
                  onClick={() => setViewing(company.id)}
                  className="text-left font-semibold underline-offset-4 hover:underline"
                >
                  {company.name}
                </button>
                <p className={`text-xs ${muted}`}>{company.ownerEmail}</p>
              </td>
              <td>
                {company.state === "unpaid"
                  ? "None"
                  : `${company.planName} (${company.billingCycle})`}
              </td>
              <td>
                <StateBadge state={company.state} />
                {company.suspendedReason && (
                  <p className={`mt-1 text-xs ${muted}`}>
                    {company.suspendedReason}
                  </p>
                )}
              </td>
              <td className="whitespace-nowrap">
                {company.state === "unpaid"
                  ? "Not started"
                  : formatDay(company.currentPeriodEnd)}
              </td>
              <td className="tabular-nums">{company.members}</td>
              <td>
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing(company)}
                  >
                    Change plan
                  </Button>
                  {company.state === "suspended" ? (
                    <Button
                      size="sm"
                      disabled={reactivate.isPending}
                      onClick={() => reactivate.mutate(company.id)}
                    >
                      Reopen
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSuspending(company)}
                    >
                      Suspend
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Pager page={page} total={data?.total ?? 0} onPage={setPage} />
      <ReasonDialog
        open={suspending !== null}
        title={`Suspend ${suspending?.name ?? ""}`}
        hint="Members can no longer open the workspace. No data is deleted."
        action="Suspend workspace"
        pending={suspend.isPending}
        onClose={() => setSuspending(null)}
        onSubmit={(reason) =>
          suspending && suspend.mutate({ id: suspending.id, reason })
        }
      />
      {editing && (
        <SubscriptionDialog
          company={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {viewing && (
        <DetailDialog id={viewing} onClose={() => setViewing(null)} />
      )}
    </>
  );
}

function DetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error } = useQuery({
    queryKey: ["platform", "company", id],
    queryFn: () => platformApi.company(id),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{data?.name ?? "Workspace"}</DialogTitle>
        </DialogHeader>
        {error && <p role="alert">{error.message}</p>}
        {!data && !error && <Loading />}
        {data && (
          <div className="space-y-6 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <StateBadge state={data.subscription.state} />
              {data.subscription.state !== "unpaid" &&
                `${data.subscription.planName}, until ${formatDay(data.subscription.currentPeriodEnd)}. `}
              Opened {formatDay(data.createdAt)}.
            </p>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {(Object.keys(LIMIT_LABELS) as Array<keyof PlanLimits>).map(
                (key) => (
                  <div key={key}>
                    <dt className={muted}>{LIMIT_LABELS[key]}</dt>
                    <dd className="font-semibold tabular-nums">
                      {data.usage[key].toLocaleString("en-US")} of{" "}
                      {data.subscription.limits[key]?.toLocaleString("en-US") ??
                        "unlimited"}
                    </dd>
                  </div>
                ),
              )}
            </dl>
            <section>
              <h3 className="font-semibold">Members</h3>
              <ul className="mt-2 divide-y divide-brand-700/10 dark:divide-white/10">
                {data.members.map((member) => (
                  <li
                    key={member.id}
                    className="flex justify-between gap-3 py-2"
                  >
                    <span className="min-w-0">
                      {member.name}
                      <span className={`block truncate ${muted}`}>
                        {member.email}
                      </span>
                    </span>
                    <span className="capitalize">{member.role}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h3 className="font-semibold">Payments</h3>
              {data.payments.length === 0 && (
                <p className={`mt-2 ${muted}`}>No payments yet.</p>
              )}
              <ul className="mt-2 divide-y divide-brand-700/10 dark:divide-white/10">
                {data.payments.map((payment) => (
                  <li
                    key={payment.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span>
                      {formatDay(payment.createdAt)},{" "}
                      {METHOD_LABELS[payment.method]}
                    </span>
                    <span className="flex items-center gap-2">
                      {payment.isTest && <TestBadge />}
                      <StateBadge state={payment.status} />
                      <span className="font-semibold tabular-nums">
                        {formatBdt(payment.amountBdt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SubscriptionDialog({
  company,
  onClose,
}: {
  company: Pick<
    PlatformCompany,
    "id" | "name" | "planCode" | "currentPeriodEnd"
  >;
  onClose: () => void;
}) {
  const { data: plans = [] } = usePlans();
  const [planCode, setPlanCode] = useState(company.planCode);
  const [endsOn, setEndsOn] = useState(company.currentPeriodEnd.slice(0, 10));
  const [note, setNote] = useState("");
  const save = usePlatformMutation(
    () =>
      platformApi.setSubscription(company.id, {
        planCode,
        // Through the end of that day in Bangladesh.
        currentPeriodEnd: new Date(`${endsOn}T23:59:59+06:00`).toISOString(),
        note: note.trim() || undefined,
      }),
    "Plan changed.",
    onClose,
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Plan for {company.name}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(undefined);
          }}
        >
          <ChoiceField
            label="Plan"
            value={planCode}
            onChange={setPlanCode}
            options={plans.map((plan) => ({
              value: plan.code,
              label: plan.name,
            }))}
          />
          <label className="block font-medium">
            Runs until
            <Input
              type="date"
              required
              className="mt-1 h-10"
              value={endsOn}
              onChange={(event) => setEndsOn(event.target.value)}
            />
          </label>
          <label className="block font-medium">
            Note for the activity log (optional)
            <Input
              className="mt-1 h-10"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <Button type="submit" disabled={save.isPending}>
            Save plan
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
