import { Check } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useChannelAccounts } from "@/hooks/useChannelAccounts";
import { useWhatsAppConnections } from "@/hooks/useWhatsAppConnections";
import { useSubscription } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import { workspacePath } from "@/lib/workspace-routes";
import { needsSetup, type SetupState, setupSteps } from "../../lib/setup-steps";
import { BusinessTypeSettings } from "../../pages/BusinessTypeSettings";

const hiddenKey = (workspaceId: string) =>
  `converra:setup-hidden:${workspaceId}`;

function readHidden(workspaceId: string): boolean {
  try {
    return localStorage.getItem(hiddenKey(workspaceId)) === "1";
  } catch {
    return false;
  }
}

/** Leads whoever sets up a new workspace to its first order. */
export function SetupGuide({
  workspaceId,
  ...state
}: Omit<SetupState, "connected"> & { workspaceId: string }) {
  const whatsapp = useWhatsAppConnections();
  const channels = useChannelAccounts();
  const { data: subscription } = useSubscription(workspaceId);
  const [hidden, setHidden] = useState(() => readHidden(workspaceId));
  // Nothing can be saved while the workspace is read-only.
  if (subscription?.canWrite === false) return null;
  // A step that turns out to be done must not flash up first.
  if (whatsapp.isLoading || channels.isLoading) return null;

  const full: SetupState = {
    ...state,
    connected:
      whatsapp.connections.some((c) => c.status === "connected") ||
      (channels.data ?? []).length > 0,
  };
  if (!needsSetup(full)) return null;
  // The type is asked for until it is known: other screens depend on it.
  if (hidden && full.settings.businessType !== null) return null;

  const steps = setupSteps(full);
  const next = steps.find((step) => !step.done);
  const doneCount = steps.filter((step) => step.done).length;
  const hide = () => {
    try {
      localStorage.setItem(hiddenKey(workspaceId), "1");
    } catch {
      // Then it only stays hidden until the page is opened again.
    }
    setHidden(true);
  };

  return (
    <section
      aria-labelledby="setup-guide"
      className="glass-card rounded-xl border p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="setup-guide" className="text-lg font-semibold">
            Get ready for your first order
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {doneCount} of {steps.length} steps done
          </p>
        </div>
        {full.settings.businessType !== null && (
          <Button variant="ghost" size="sm" className="shrink-0" onClick={hide}>
            Hide guide
          </Button>
        )}
      </div>
      <div
        aria-hidden="true"
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
      >
        <div
          className="brand-fill h-full rounded-full transition-[width] motion-reduce:transition-none"
          style={{ width: `${(doneCount / steps.length) * 100}%` }}
        />
      </div>
      <ol className="mt-2 divide-y divide-slate-200 dark:divide-slate-700">
        {steps.map((step, index) => (
          <li key={step.key} className="flex gap-3 py-4 last:pb-0">
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
                step.done
                  ? "brand-fill text-white"
                  : step === next
                    ? "border-2 border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300"
                    : "border border-slate-300 text-slate-500 dark:border-slate-600 dark:text-slate-400",
              )}
            >
              {step.done ? (
                <Check className="size-4" aria-label="Done" />
              ) : (
                index + 1
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <h3
                    className={cn(
                      "text-sm font-semibold",
                      step.done && "text-slate-500 dark:text-slate-400",
                    )}
                  >
                    {step.title}
                  </h3>
                  {!step.done && (
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      {step.why}
                    </p>
                  )}
                </div>
                {!step.done && step.action && (
                  <Button
                    asChild
                    size="sm"
                    variant={step === next ? "default" : "outline"}
                  >
                    <Link to={workspacePath(workspaceId, ...step.action.path)}>
                      {step.action.label}
                    </Link>
                  </Button>
                )}
              </div>
              {step.key === "type" && !step.done && (
                <div className="mt-3">
                  <BusinessTypeSettings />
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
