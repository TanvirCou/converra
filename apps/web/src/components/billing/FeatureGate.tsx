import { Loader2, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import {
  FEATURE_LABELS,
  type PlanFeature,
  useSubscription,
} from "@/lib/api/billing";
import { workspacePath } from "@/lib/workspace-routes";

/** Explains a feature the plan lacks instead of letting its requests fail. */
export function FeatureGate({
  feature,
  children,
}: {
  feature: PlanFeature;
  children: ReactNode;
}) {
  const { activeWorkspace } = useWorkspace();
  const { data, error, refetch } = useSubscription(activeWorkspace?.id);
  if (!activeWorkspace) return null;
  if (error && !data) {
    return <LoadError message={error.message} onRetry={refetch} />;
  }
  if (!data) return <Loading />;
  if (data.features.includes(feature)) return children;
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <Lock className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
      <h2 className="mt-4 text-lg font-semibold">
        {FEATURE_LABELS[feature]}: not in the {data.planName} plan
      </h2>
      {activeWorkspace.role === "owner" ? (
        <Button asChild className="mt-5">
          <Link to={workspacePath(activeWorkspace.id, "billing")}>
            Compare plans
          </Link>
        </Button>
      ) : (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Ask the workspace owner to change the plan.
        </p>
      )}
    </div>
  );
}

export function Loading() {
  return (
    <Loader2
      className="mx-auto my-20 h-7 w-7 animate-spin text-slate-400"
      aria-label="Loading"
    />
  );
}

export function LoadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => unknown;
}) {
  return (
    <div role="alert" className="py-16 text-center">
      <p className="text-sm">{message}</p>
      <Button className="mt-4" variant="outline" onClick={() => void onRetry()}>
        Try again
      </Button>
    </div>
  );
}
