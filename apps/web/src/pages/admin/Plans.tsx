import { Plus } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  FEATURE_LABELS,
  LIMIT_LABELS,
  platformApi,
  type Plan,
  type PlanFeature,
  type PlanLimits,
} from "../../lib/api/billing";
import {
  Check,
  card,
  Failed,
  Loading,
  muted,
  usePlans,
  usePlatformMutation,
} from "./shared";

const NEW_PLAN: Plan = {
  code: "",
  name: "",
  description: "",
  priceMonthlyBdt: 1000,
  priceYearlyBdt: 10_000,
  limits: {
    members: 5,
    connections: 1,
    businesses: null,
    ordersPerMonth: null,
  },
  features: ["sales"],
  isActive: false,
  isFeatured: false,
  sortOrder: 100,
};

export function Plans() {
  const { data, error } = usePlans();
  const [adding, setAdding] = useState(false);
  if (error) return <Failed message={error.message} />;
  if (!data) return <Loading />;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`text-sm ${muted}`}>
          These prices show on the public pricing page at once.
        </p>
        {!adding && (
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add a plan
          </Button>
        )}
      </div>
      {adding && (
        <PlanForm plan={NEW_PLAN} isNew onDone={() => setAdding(false)} />
      )}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {data.map((plan) => (
          <PlanForm key={plan.code} plan={plan} />
        ))}
      </div>
    </>
  );
}

function PlanForm({
  plan,
  isNew = false,
  onDone,
}: {
  plan: Plan;
  isNew?: boolean;
  onDone?: () => void;
}) {
  const [draft, setDraft] = useState(plan);
  useEffect(() => {
    setDraft(plan);
  }, [plan]);
  const save = usePlatformMutation(
    isNew ? platformApi.createPlan : platformApi.updatePlan,
    `${draft.name} saved.`,
    onDone,
  );
  const set = (change: Partial<Plan>) =>
    setDraft((current) => ({ ...current, ...change }));
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(draft);
  };
  const numberField = "mt-1 h-9 tabular-nums";

  return (
    <form onSubmit={onSubmit} className={`${card} space-y-4 text-sm`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="font-medium">
          Name
          <Input
            className="mt-1 h-9"
            required
            maxLength={60}
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
          />
        </label>
        {isNew ? (
          <label className="font-medium">
            Short code
            <Input
              className="mt-1 h-9"
              required
              pattern="[a-z0-9_]{2,40}"
              title="Small letters, numbers and _"
              placeholder="team_plus"
              value={draft.code}
              onChange={(event) => set({ code: event.target.value })}
            />
          </label>
        ) : (
          <label className="font-medium">
            Position on the pricing page
            <Input
              type="number"
              min={0}
              max={1000}
              required
              className={numberField}
              value={draft.sortOrder}
              onChange={(event) =>
                set({ sortOrder: Number(event.target.value) })
              }
            />
          </label>
        )}
        <label className="font-medium sm:col-span-2">
          Description
          <Input
            className="mt-1 h-9"
            maxLength={300}
            value={draft.description}
            onChange={(event) => set({ description: event.target.value })}
          />
        </label>
        {(
          [
            ["priceMonthlyBdt", "Monthly price (BDT)"],
            ["priceYearlyBdt", "Yearly price (BDT)"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="font-medium">
            {label}
            <Input
              type="number"
              min={1}
              required
              className={numberField}
              value={draft[key]}
              onChange={(event) => set({ [key]: Number(event.target.value) })}
            />
          </label>
        ))}
        {(Object.keys(LIMIT_LABELS) as Array<keyof PlanLimits>).map((key) => (
          <label key={key} className="font-medium">
            {key === "ordersPerMonth" ? "Orders a month" : LIMIT_LABELS[key]}
            <Input
              type="number"
              min={key === "connections" ? 0 : 1}
              required={key === "connections"}
              placeholder="Unlimited"
              className={numberField}
              value={draft.limits[key] ?? ""}
              onChange={(event) =>
                set({
                  limits: {
                    ...draft.limits,
                    [key]:
                      event.target.value === "" && key !== "connections"
                        ? null
                        : Number(event.target.value),
                  },
                })
              }
            />
          </label>
        ))}
      </div>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-2 font-medium">Included</legend>
        {(Object.keys(FEATURE_LABELS) as PlanFeature[]).map((feature) => (
          <Check
            key={feature}
            label={FEATURE_LABELS[feature]}
            checked={draft.features.includes(feature)}
            onChange={(checked) =>
              set({
                features: checked
                  ? [...draft.features, feature]
                  : draft.features.filter((item) => item !== feature),
              })
            }
          />
        ))}
      </fieldset>
      <div className="space-y-3 border-t border-brand-700/10 pt-4 dark:border-white/10">
        <Check
          label="Offered for sale"
          hint="Workspaces already on a hidden plan keep it."
          checked={draft.isActive}
          onChange={(isActive) => set({ isActive })}
        />
        <Check
          label="Recommended"
          hint="Highlighted on the pricing page."
          checked={draft.isFeatured}
          onChange={(isFeatured) => set({ isFeatured })}
        />
      </div>
      {!isNew && (
        <p className={muted}>
          Limits and features change at once for every workspace on this plan. A
          new price applies from the next payment.
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {isNew ? "Create plan" : `Save ${plan.name}`}
        </Button>
        {isNew && (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
