import { useState } from "react";
import { Link } from "react-router";
import { CycleToggle, PlanCards } from "../components/billing/PlanCards";
import { useAuth } from "../contexts/auth-context";
import { useWorkspace } from "../contexts/workspace-context";
import type { BillingCycle } from "../lib/api/billing";
import { usePublicPlans } from "../lib/api/site";
import { IS_DEMO } from "../lib/demo";
import { workspacePath } from "../lib/workspace-routes";
import { muted, primaryButton, StartLink } from "./SiteLayout";

/** Live plans. Members go straight to checkout, visitors to sign-up. */
export function PlanPicker({ className = "" }: { className?: string }) {
  const { isAuthenticated } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const { data: plans, error, refetch } = usePublicPlans();
  const [cycle, setCycle] = useState<BillingCycle>("monthly");

  if (error) {
    return (
      <div className={`glass-card rounded-3xl border p-7 ${className}`}>
        <p>The prices could not be loaded.</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="mt-2 font-semibold underline underline-offset-4"
        >
          Load again
        </button>
      </div>
    );
  }
  if (!plans) {
    return (
      <div
        className={`grid gap-5 md:grid-cols-2 lg:grid-cols-3 ${className}`}
        aria-busy="true"
      >
        {[0, 1, 2].map((key) => (
          <div
            key={key}
            className="glass-card h-[36rem] animate-pulse rounded-3xl border"
          />
        ))}
      </div>
    );
  }
  return (
    <div className={className}>
      <CycleToggle value={cycle} plans={plans} onChange={setCycle} />
      <div className="mt-6">
        <PlanCards
          plans={plans}
          cycle={cycle}
          action={(plan) =>
            isAuthenticated && activeWorkspaceId && !IS_DEMO ? (
              <Link
                to={`${workspacePath(activeWorkspaceId, "billing")}?plan=${plan.code}&cycle=${cycle}`}
                className={`${primaryButton} w-full`}
              >
                Choose {plan.name}
              </Link>
            ) : (
              <StartLink className={`${primaryButton} w-full`} />
            )
          }
        />
      </div>
      <p className={`mt-5 ${muted}`}>
        Prices are per workspace, in Bangladeshi taka. You pay only when you
        choose to.
      </p>
    </div>
  );
}
