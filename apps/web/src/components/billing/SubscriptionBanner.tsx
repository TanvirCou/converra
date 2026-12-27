import { AlertTriangle, Clock } from "lucide-react";
import { Link } from "react-router";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatDay, useSubscription } from "@/lib/api/billing";
import { workspacePath } from "@/lib/workspace-routes";

const DAY_MS = 86_400_000;
const NOTICE_DAYS = 5;

/** Tells everyone in the workspace before, and after, writing stops. */
export function SubscriptionBanner() {
  const { activeWorkspace } = useWorkspace();
  const { data: subscription } = useSubscription(activeWorkspace?.id);
  if (!activeWorkspace || !subscription) return null;

  const { state, currentPeriodEnd, writesEndAt, suspendedReason } =
    subscription;
  const daysLeft = Math.ceil(
    (Date.parse(currentPeriodEnd) - Date.now()) / DAY_MS,
  );
  let text: string;
  if (state === "suspended") {
    text = `This workspace is suspended${suspendedReason ? `: ${suspendedReason}` : ""}. Contact support to restore access.`;
  } else if (state === "unpaid") {
    text = "This workspace is read-only until you choose a plan.";
  } else if (state === "expired") {
    text = "The subscription has ended, so this workspace is read-only.";
  } else if (state === "grace") {
    text = `Payment is due. The workspace becomes read-only on ${formatDay(writesEndAt)}.`;
  } else if (daysLeft <= NOTICE_DAYS) {
    text = `The ${state === "trialing" ? "free trial" : "current period"} ends on ${formatDay(currentPeriodEnd)}.`;
  } else {
    return null;
  }

  const urgent = state === "suspended" || state === "expired";
  const Icon = urgent ? AlertTriangle : Clock;
  return (
    <div
      role="status"
      className={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm font-medium ${
        urgent
          ? "bg-red-50 text-red-800 dark:bg-red-950/60 dark:text-red-200"
          : "bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
      }`}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{text}</span>
      {state !== "suspended" &&
        (activeWorkspace.role === "owner" ? (
          <Link
            to={workspacePath(activeWorkspace.id, "billing")}
            className="shrink-0 underline underline-offset-2"
          >
            {state === "unpaid" ? "Choose a plan" : "Renew plan"}
          </Link>
        ) : (
          <span className="shrink-0 opacity-80">
            {state === "unpaid"
              ? "Ask the workspace owner to choose one."
              : "Ask the workspace owner to renew."}
          </span>
        ))}
    </div>
  );
}
