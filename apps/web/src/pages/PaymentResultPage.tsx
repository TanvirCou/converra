import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clock, type LucideIcon, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router";
import { TestBadge } from "../components/billing/StateBadge";
import { Button } from "../components/ui/button";
import { useWorkspace } from "../contexts/workspace-context";
import {
  billingApi,
  type CheckoutStatus,
  formatBdt,
  formatDay,
} from "../lib/api/billing";
import { workspacePath } from "../lib/workspace-routes";
import { gsap, MOTION_OK, useGSAP } from "../site/motion";

const muted = "text-slate-600 dark:text-dark-text-secondary";

const RESULTS: Record<
  CheckoutStatus,
  { icon: LucideIcon; tone: string; title: string; body: string }
> = {
  paid: {
    icon: Check,
    tone: "brand-fill",
    title: "Payment received",
    body: "Your plan is active. You can go straight back to work.",
  },
  started: {
    icon: Clock,
    tone: "bg-marigold-700",
    title: "Waiting for PayStation",
    body: "We have not had a confirmation yet. This page checks again by itself. If you did not finish paying, you can start again.",
  },
  failed: {
    icon: X,
    tone: "bg-red-600",
    title: "The payment did not go through",
    body: "Your plan has not changed. If money left your account, keep the invoice number below and contact us.",
  },
  expired: {
    icon: Clock,
    tone: "bg-slate-500",
    title: "This payment was not finished",
    body: "It took too long, so we closed it. Your plan has not changed.",
  },
  review: {
    icon: TriangleAlert,
    tone: "bg-marigold-700",
    title: "We are checking your payment",
    body: "PayStation confirmed a payment, but the details do not match the order. A person will look at it. Please do not pay again.",
  },
};

/** Where PayStation sends the customer back to. */
export function PaymentResultPage() {
  const { invoice = "" } = useParams();
  const { activeWorkspace, activeWorkspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const root = useRef<HTMLDivElement>(null);
  const { data, error, refetch } = useQuery({
    queryKey: ["billing", activeWorkspace?.id, "checkout", invoice],
    queryFn: () => billingApi.checkout(invoice),
    enabled: Boolean(activeWorkspace),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.status === "started" ? 5000 : false,
  });
  const status = data?.status;
  useEffect(() => {
    if (status !== "paid") return;
    // The banner and the locked features read these.
    void queryClient.invalidateQueries({
      queryKey: ["billing"],
      predicate: (query) => query.queryKey[2] !== "checkout",
    });
  }, [status, queryClient]);
  useGSAP(
    () => {
      if (!status) return;
      gsap.matchMedia().add(MOTION_OK, () => {
        gsap.from("[data-mark]", {
          scale: 0,
          rotation: -30,
          duration: 0.7,
          ease: "back.out(2)",
        });
        if (status !== "paid") return;
        gsap.fromTo(
          "[data-ring]",
          { scale: 0.6, autoAlpha: 0.7 },
          {
            scale: 2.1,
            autoAlpha: 0,
            duration: 1.3,
            ease: "power2.out",
            stagger: 0.18,
          },
        );
      });
    },
    { scope: root, dependencies: [status] },
  );

  const billingUrl = activeWorkspaceId
    ? workspacePath(activeWorkspaceId, "billing")
    : "/chat";
  const result = status && RESULTS[status];
  const Icon = result?.icon;
  return (
    <div
      ref={root}
      className="grid h-full place-items-center overflow-y-auto brand-canvas p-4"
    >
      <section
        aria-live="polite"
        className="glass w-full max-w-lg rounded-3xl p-7 text-center sm:p-10"
      >
        {error && !data && (
          <>
            <h1 className="text-2xl font-semibold">
              The payment could not be loaded
            </h1>
            <p className={`mt-2 ${muted}`}>{error.message}</p>
            <Button className="mt-6" onClick={() => void refetch()}>
              Try again
            </Button>
          </>
        )}
        {!data && !error && (
          <>
            <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-brand-700/20 border-t-brand-600" />
            <h1 className="mt-5 text-2xl font-semibold">
              Checking your payment
            </h1>
          </>
        )}
        {data && result && Icon && (
          <>
            <div className="relative mx-auto h-20 w-20">
              {[0, 1].map((ring) => (
                <span
                  key={ring}
                  data-ring
                  aria-hidden="true"
                  className="invisible absolute inset-0 rounded-full border-2 border-brand-500"
                />
              ))}
              <span
                data-mark
                className={`relative grid h-20 w-20 place-items-center rounded-full text-white ${result.tone}`}
              >
                <Icon className="h-10 w-10" strokeWidth={2.5} />
              </span>
            </div>
            <h1 className="mt-6 text-3xl font-semibold tracking-tight">
              {result.title}
            </h1>
            <p className={`mx-auto mt-2 max-w-sm ${muted}`}>{result.body}</p>
            <dl className="mt-7 space-y-2.5 border-y border-brand-700/10 py-5 text-left dark:border-white/10 [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&_dd]:break-all [&_dd]:text-right [&_dd]:font-medium">
              <div>
                <dt className={muted}>Amount</dt>
                <dd className="flex items-center gap-2">
                  {data.mode === "sandbox" && <TestBadge />}
                  {formatBdt(data.amountBdt)}
                </dd>
              </div>
              <div>
                <dt className={muted}>Invoice</dt>
                <dd>{data.invoice}</dd>
              </div>
              {data.transactionId && (
                <div>
                  <dt className={muted}>Transaction</dt>
                  <dd>{data.transactionId}</dd>
                </div>
              )}
              {data.paidWith && (
                <div>
                  <dt className={muted}>Paid with</dt>
                  <dd>{data.paidWith}</dd>
                </div>
              )}
              <div>
                <dt className={muted}>Date</dt>
                <dd>{formatDay(data.createdAt)}</dd>
              </div>
            </dl>
            <div className="mt-7 flex flex-col gap-2 sm:flex-row sm:justify-center">
              {status === "paid" ? (
                <Button asChild className="h-11 rounded-xl px-6 text-base">
                  <Link to="/chat">Open my workspace</Link>
                </Button>
              ) : (
                status !== "review" && (
                  <Button asChild className="h-11 rounded-xl px-6 text-base">
                    <Link
                      to={`${billingUrl}?plan=${data.planCode}&cycle=${data.billingCycle}`}
                    >
                      Try again
                    </Link>
                  </Button>
                )
              )}
              <Button
                asChild
                variant="ghost"
                className="h-11 rounded-xl px-6 text-base"
              >
                <Link to={billingUrl}>Plan & billing</Link>
              </Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
