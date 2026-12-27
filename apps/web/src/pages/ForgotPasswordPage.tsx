import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  ArrowRight,
  LoaderCircle,
  MailCheck,
  ShieldCheck,
} from "lucide-react";
import * as React from "react";
import { useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import { AuthPageShell } from "../components/auth/AuthPageShell";
import { Button } from "../components/ui/button";
import { FormField } from "../components/ui/form-field";
import { useForgotPassword } from "../hooks/useAuthMutations";
import { buildAuthUrl, getSafeAuthRedirect } from "../lib/auth-redirect";
import {
  type ForgotPasswordFormData,
  forgotPasswordSchema,
} from "../lib/schemas/auth";
import { Trans, useTranslation } from "react-i18next";

export function ForgotPasswordPage() {
  const { t } = useTranslation();

  const [searchParams] = useSearchParams();
  const redirectTo = getSafeAuthRedirect(searchParams.get("redirect"));
  const suggestedEmail = searchParams.get("email") ?? "";
  const [isSubmitted, setIsSubmitted] = React.useState(false);
  const [submittedEmail, setSubmittedEmail] = React.useState("");
  const forgotPasswordMutation = useForgotPassword();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: suggestedEmail,
    },
  });

  const onSubmit = (data: ForgotPasswordFormData) => {
    forgotPasswordMutation.mutate(
      { email: data.email },
      {
        onSuccess: () => {
          setSubmittedEmail(data.email);
          setIsSubmitted(true);
        },
        onError: () => {
          // Backend always returns success to prevent email enumeration
          // but we show success anyway for the same reason
          setSubmittedEmail(data.email);
          setIsSubmitted(true);
        },
      },
    );
  };

  if (isSubmitted) {
    return (
      <AuthPageShell variant="recovery">
        <div
          className="flex flex-col items-center text-center"
          aria-live="polite"
        >
          <div className="relative mb-7">
            <div
              className="absolute inset-0 scale-150 rounded-full bg-brand-500/10"
              aria-hidden="true"
            />
            <span className="relative grid h-16 w-16 place-items-center rounded-2xl bg-[#e4f6f2] text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
              <MailCheck aria-hidden="true" className="h-8 w-8" />
            </span>
          </div>
          <h1 className="text-3xl font-semibold tracking-[-0.02em] text-slate-950 text-balance sm:text-4xl dark:text-dark-text-primary">
            {t("auth.checkInbox", "Check your inbox")}
          </h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-slate-600 dark:text-dark-text-secondary">
            <Trans
              i18nKey="auth.resetLinkSent"
              values={{ email: submittedEmail }}
              defaults="If an account exists for <strong>{{email}}</strong>, we've sent a secure password reset link."
              components={{
                strong: (
                  <strong className="break-all font-semibold text-slate-900 dark:text-dark-text-primary" />
                ),
              }}
            />
          </p>

          <div className="mt-7 w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left dark:border-dark-border dark:bg-dark-tertiary/60">
            <p className="text-sm font-semibold text-slate-800 dark:text-dark-text-primary">
              {t("auth.nothingYet", "Nothing yet?")}
            </p>
            <p className="mt-1 text-sm leading-5 text-slate-500 dark:text-dark-text-secondary">
              <Trans
                i18nKey="auth.nothingYetHint"
                defaults="Allow a few minutes, then check your spam folder or <retry>try another email</retry>."
                components={{
                  retry: (
                    <button
                      type="button"
                      onClick={() => setIsSubmitted(false)}
                      className="rounded-sm font-semibold text-brand-700 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:text-brand-300"
                    />
                  ),
                }}
              />
            </p>
          </div>

          <Button
            asChild
            size="lg"
            className="mt-7 h-12 w-full rounded-xl brand-fill text-white shadow-lg shadow-brand-700/15"
          >
            <Link to={buildAuthUrl("/login", redirectTo, submittedEmail)}>
              {t("auth.returnToSignIn", "Return to sign in")}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell variant="recovery">
      <div>
        <Link
          to={buildAuthUrl("/login", redirectTo, suggestedEmail)}
          className="mb-8 inline-flex items-center gap-2 rounded-sm text-sm font-semibold text-slate-500 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:text-dark-text-secondary dark:hover:text-brand-300 dark:focus-visible:ring-offset-dark-elevated"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          {t("auth.backToSignIn", "Back to sign in")}
        </Link>

        <h1 className="text-3xl font-semibold tracking-[-0.02em] text-slate-950 text-balance sm:text-4xl dark:text-dark-text-primary">
          {t("auth.forgotPasswordTitle", "Forgot your password?")}
        </h1>
        <p className="mt-3 max-w-lg text-base leading-relaxed text-slate-600 dark:text-dark-text-secondary">
          {t(
            "auth.forgotPasswordSubtitle",
            "Enter the email you use for Converra. We'll send instructions to help you choose a new password.",
          )}
        </p>

        <form
          onSubmit={handleSubmit(onSubmit)}
          className="mt-8 space-y-5 [&_input]:h-12 [&_input]:text-base [&_input]:rounded-xl [&_input]:px-3.5"
          aria-busy={forgotPasswordMutation.isPending}
          noValidate
        >
          <FormField
            label={t("auth.workEmail", "Work email")}
            id="email"
            type="email"
            placeholder="you@company.com"
            registration={register("email")}
            error={errors.email}
            autoComplete="email"
            autoFocus
          />

          <Button
            type="submit"
            size="lg"
            className="h-12 w-full rounded-xl brand-fill text-white shadow-lg shadow-brand-700/15"
            disabled={forgotPasswordMutation.isPending}
          >
            {forgotPasswordMutation.isPending ? (
              <>
                <LoaderCircle aria-hidden="true" className="animate-spin" />
                {t("auth.sendingSecureLink", "Sending secure link…")}
              </>
            ) : (
              <>
                {t("auth.sendResetLink", "Send reset link")}
                <ArrowRight aria-hidden="true" />
              </>
            )}
          </Button>
        </form>

        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-dark-border dark:bg-dark-tertiary/50">
          <ShieldCheck
            aria-hidden="true"
            className="mt-0.5 h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300"
          />
          <p className="text-xs leading-5 text-slate-500 dark:text-dark-text-secondary">
            {t(
              "auth.forgotPasswordPrivacyNote",
              "For your privacy, we'll show the same confirmation whether or not an account is registered with that email.",
            )}
          </p>
        </div>
      </div>
    </AuthPageShell>
  );
}
