import "@fontsource-variable/anek-latin/standard.css";
import { Check, CheckCircle2, LockKeyhole, UsersRound } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { gsap, MOTION_OK, useGSAP } from "../../site/motion";
import { ThemeButton } from "../../site/SiteLayout";
import { TerritoryMap } from "../../site/TerritoryMap";
import { BrandLogo } from "../brand/BrandLogo";
import { LanguageSwitcher } from "../settings/LanguageSwitcher";

type AuthPageShellProps = {
  children: ReactNode;
  variant: "login" | "register" | "recovery" | "setup";
  /** Replaces the preview beside the form on large screens. */
  aside?: ReactNode;
  /** Extra control in the top bar, such as signing out. */
  action?: ReactNode;
};

const registerHighlights = [
  {
    key: "auth.highlights.sharedOwnership",
    en: "Shared ownership, clear handoffs",
  },
  {
    key: "auth.highlights.privateNotes",
    en: "Private notes stay with your team",
  },
  { key: "auth.highlights.history", en: "Conversation history in one place" },
];

/** The three steps from nothing to an open workspace. */
export function SignupSteps({ current }: { current: 1 | 2 | 3 }) {
  const { t } = useTranslation();
  const steps = [
    t("auth.steps.account", "Account"),
    t("auth.steps.email", "Email"),
    t("auth.steps.workspace", "Workspace"),
  ];
  return (
    <ol
      aria-label={t("auth.steps.label", "Sign-up steps")}
      className="mb-7 flex items-center gap-1.5 text-sm font-medium sm:gap-2"
    >
      {steps.map((label, index) => {
        const number = index + 1;
        const done = number < current;
        return (
          <li
            key={label}
            aria-current={number === current ? "step" : undefined}
            className={`flex items-center gap-1.5 sm:gap-2 ${number > current ? "text-slate-500 dark:text-dark-text-secondary" : ""}`}
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={`h-0.5 w-2 rounded sm:w-9 ${number <= current ? "bg-brand-600 dark:bg-brand-400" : "bg-brand-700/20 dark:bg-white/15"}`}
              />
            )}
            <span
              className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${number <= current ? "brand-fill text-white" : "border border-brand-700/30 dark:border-white/25"}`}
            >
              {done ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                number
              )}
            </span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

/** Every page before the workspace: sign-in, sign-up, recovery and setup. */
export function AuthPageShell({
  children,
  variant,
  aside,
  action,
}: AuthPageShellProps) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      gsap.matchMedia().add(MOTION_OK, () => {
        gsap
          .timeline({ defaults: { ease: "power3.out" } })
          .fromTo(
            "[data-route]",
            { strokeDasharray: 1, strokeDashoffset: 1 },
            { strokeDashoffset: 0, duration: 2.4, ease: "power1.inOut" },
          )
          .from(
            "[data-stop]",
            {
              scale: 0,
              transformOrigin: "50% 50%",
              stagger: 0.35,
              duration: 0.5,
              ease: "back.out(2.4)",
            },
            0.5,
          )
          .from(
            "[data-aside] > *",
            {
              y: 30,
              autoAlpha: 0,
              duration: 0.8,
              stagger: 0.14,
              clearProps: "all",
            },
            0.15,
          );
      });
    },
    { scope: root },
  );

  return (
    <div
      ref={root}
      className="relative isolate flex min-h-dvh flex-col font-site text-slate-900 brand-canvas dark:text-dark-text-primary"
    >
      <div
        className="absolute inset-0 -z-10 overflow-hidden"
        aria-hidden="true"
      >
        <TerritoryMap route className="h-full w-full opacity-70" />
      </div>
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pt-4 sm:px-6 sm:pt-6">
        <Link
          to="/"
          className="glass rounded-2xl px-4 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
        >
          <BrandLogo className="text-xl sm:text-2xl" alt="Converra home" />
        </Link>
        <div className="glass flex items-center gap-1 rounded-2xl p-1">
          <LanguageSwitcher
            showLabel={false}
            className="[&_button]:h-10 [&_button]:w-28 sm:[&_button]:w-36 [&_button]:rounded-xl [&_button]:border-0 [&_button]:bg-transparent [&_button]:shadow-none dark:[&_button]:bg-transparent"
          />
          <ThemeButton />
          {action}
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-10 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.92fr)] lg:gap-14">
        <section className="glass mx-auto w-full max-w-[35rem] rounded-[1.75rem] p-6 sm:p-9">
          {children}
        </section>
        <aside data-aside className="hidden min-w-0 lg:block">
          {aside ?? <DefaultAside variant={variant} />}
          <p className="mt-6 flex items-center gap-2.5 text-sm text-slate-700 dark:text-dark-text-secondary">
            <LockKeyhole aria-hidden="true" className="h-4 w-4 shrink-0" />
            {t(
              "auth.shell.privacyNote",
              "Your workspace data stays private to your team.",
            )}
          </p>
        </aside>
      </main>
    </div>
  );
}

function DefaultAside({ variant }: { variant: AuthPageShellProps["variant"] }) {
  const { t } = useTranslation();
  const isRegister = variant === "register";
  const isRecovery = variant === "recovery";
  return (
    <>
      <h2 className="max-w-md text-4xl font-semibold leading-[1.08] tracking-[-0.02em] text-balance xl:text-5xl">
        {isRegister
          ? t(
              "auth.shell.registerHeadline",
              "One conversation. The whole team in sync.",
            )
          : isRecovery
            ? t(
                "auth.shell.recoveryHeadline",
                "A secure way back to your workspace.",
              )
            : t(
                "auth.shell.loginHeadline",
                "Pick up every conversation right where you left it.",
              )}
      </h2>
      <p className="mt-4 max-w-md text-lg leading-relaxed text-slate-700 dark:text-dark-text-secondary">
        {isRegister
          ? t(
              "auth.shell.registerBody",
              "Turn customer messages into clear, accountable teamwork—without losing the human touch.",
            )
          : isRecovery
            ? t(
                "auth.shell.recoveryBody",
                "Reset instructions are sent privately, links are time-limited, and your account details remain protected.",
              )
            : t(
                "auth.shell.loginBody",
                "Assignments, notes, and customer context stay together, so your team can respond with confidence.",
              )}
      </p>
      <div className="mt-8">
        {isRecovery ? <RecoveryPreview /> : <ConversationPreview />}
      </div>
    </>
  );
}

function ConversationPreview() {
  const { t } = useTranslation();

  return (
    <div>
      <div className="glass rounded-3xl p-5">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-full brand-fill text-sm font-bold text-white">
            RS
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">
              {t("auth.preview.contactName", "Rahman Store")}
            </p>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-dark-text-secondary">
              {t("auth.preview.contactMeta", "Online now")}
            </p>
          </div>
          <span className="h-2 w-2 rounded-full bg-brand-500" />
        </div>

        <div className="mt-5 rounded-2xl rounded-tl-md bg-white px-4 py-3 text-sm leading-5 shadow-sm dark:bg-dark-tertiary">
          {t(
            "auth.preview.incoming",
            "Thanks! Could you send the updated quote before 3pm?",
          )}
          <p className="mt-1 text-right text-[0.65rem] text-slate-600 dark:text-dark-text-secondary">
            10:42
          </p>
        </div>

        <div className="ml-9 mt-3 rounded-2xl rounded-br-md bg-brand-600 px-4 py-3 text-sm leading-5 text-white shadow-sm">
          {t(
            "auth.preview.outgoing",
            "Yes. Nadia is preparing it now and will send it shortly.",
          )}
          <p className="mt-1 flex items-center justify-end gap-1 text-[0.65rem] text-brand-100">
            10:43 <Check aria-hidden="true" className="h-3 w-3" />
          </p>
        </div>

        <div className="mt-4 flex items-center justify-between rounded-xl bg-brand-600/10 dark:bg-white/[0.06] px-3 py-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-dark-text-secondary">
            <UsersRound aria-hidden="true" className="h-3.5 w-3.5" />
            {t("auth.preview.assignedTo", "Assigned to Nadia")}
          </div>
          <span className="rounded-full bg-brand-500/18 px-2 py-1 text-[0.65rem] font-semibold text-brand-700 dark:text-brand-300">
            {t("auth.preview.inProgress", "In progress")}
          </span>
        </div>
      </div>

      <ul className="mt-5 grid gap-2">
        {registerHighlights.map((item) => (
          <li
            key={item.key}
            className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-dark-text-secondary"
          >
            <CheckCircle2
              aria-hidden="true"
              className="h-4 w-4 text-brand-700 dark:text-brand-300"
            />
            {t(item.key, item.en)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RecoveryPreview() {
  const { t } = useTranslation();

  const steps = [
    {
      number: "01",
      title: t("auth.recovery.step1Title", "Request received"),
      detail: t(
        "auth.recovery.step1Detail",
        "Enter the email linked to your workspace.",
      ),
    },
    {
      number: "02",
      title: t("auth.recovery.step2Title", "Secure link sent"),
      detail: t(
        "auth.recovery.step2Detail",
        "Follow the time-limited link in your inbox.",
      ),
    },
    {
      number: "03",
      title: t("auth.recovery.step3Title", "Choose a new password"),
      detail: t(
        "auth.recovery.step3Detail",
        "Return to your team with a fresh sign-in.",
      ),
    },
  ];

  return (
    <ol className="glass rounded-3xl p-6">
      {steps.map((step, index) => (
        <li key={step.number} className="relative flex gap-4 pb-6 last:pb-0">
          {index < steps.length - 1 && (
            <span
              className="absolute left-[1.05rem] top-9 h-[calc(100%-1.75rem)] w-px bg-brand-600/30"
              aria-hidden="true"
            />
          )}
          <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full border border-brand-400/35 bg-brand-500/15 text-[0.65rem] font-bold tracking-wider text-brand-700 dark:text-brand-300">
            {step.number}
          </span>
          <div className="pt-0.5">
            <p className="text-sm font-semibold">{step.title}</p>
            <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-dark-text-secondary">
              {step.detail}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
