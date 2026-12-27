import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  EMPTY_SELECT_VALUE,
} from "@/components/ui/select";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  MailCheck,
} from "lucide-react";
import * as React from "react";
import { useForm } from "react-hook-form";
import { Trans, useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router";
import { AuthPageShell, SignupSteps } from "../components/auth/AuthPageShell";
import { Button } from "../components/ui/button";
import { FormField } from "../components/ui/form-field";
import { useAuth } from "../contexts/auth-context";
import {
  buildAuthUrl,
  buildPostRegistrationLoginUrl,
  getInvitationTokenFromRedirect,
  getSafeAuthRedirect,
} from "../lib/auth-redirect";
import { API_BASE_URL } from "../lib/api/client";
import { useSiteInfo } from "../lib/api/site";
import { productAnalytics } from "../lib/product-analytics";
import { type RegisterFormData, registerSchema } from "../lib/schemas";

/** How hard a password is to guess: length counts most, then variety. */
function PasswordStrength({ password }: { password: string }) {
  const { t } = useTranslation();
  if (!password) return null;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) =>
    kind.test(password),
  ).length;
  const score =
    password.length < 8
      ? 1
      : Math.min(
          4,
          1 +
            (kinds >= 2 ? 1 : 0) +
            (kinds >= 3 ? 1 : 0) +
            (password.length >= 12 ? 1 : 0),
        );
  const label = [
    t("auth.strength.short", "Too short or simple"),
    t("auth.strength.fair", "Fair"),
    t("auth.strength.good", "Good"),
    t("auth.strength.strong", "Strong"),
  ][score - 1];
  const color = [
    "bg-red-500",
    "bg-marigold-400",
    "bg-brand-500",
    "bg-brand-600",
  ][score - 1];
  return (
    <div className="flex items-center gap-3 text-sm" aria-live="polite">
      <span className="grid flex-1 grid-cols-4 gap-1.5" aria-hidden="true">
        {[1, 2, 3, 4].map((bar) => (
          <span
            key={bar}
            className={`h-1.5 rounded-full transition-colors ${bar <= score ? color : "bg-brand-700/15 dark:bg-white/15"}`}
          />
        ))}
      </span>
      {label}
    </div>
  );
}

export function RegisterPage() {
  const { t } = useTranslation();

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = getSafeAuthRedirect(searchParams.get("redirect"));
  const invitationToken = getInvitationTokenFromRedirect(redirectTo);
  const isInvitationRegistration = Boolean(invitationToken);
  const suggestedEmail = searchParams.get("email") ?? "";
  const {
    register: registerUser,
    isLoading,
    error,
    clearError,
    isAuthenticated,
  } = useAuth();
  const { data: site } = useSiteInfo();
  const [discoverySources, setDiscoverySources] = React.useState<
    Array<{ value: string; label: string }>
  >([]);
  const [discoverySource, setDiscoverySource] = React.useState("");
  const [discoveryOther, setDiscoveryOther] = React.useState("");
  React.useEffect(() => {
    if (isInvitationRegistration) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    // Optional host capability: self-hosted servers need not provide this route.
    void fetch(`${API_BASE_URL}/auth/registration-options`, {
      signal: controller.signal,
    })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((payload: unknown) => {
        if (
          controller.signal.aborted ||
          !payload ||
          typeof payload !== "object"
        )
          return;
        const options = (payload as { discoverySources?: unknown })
          .discoverySources;
        if (
          Array.isArray(options) &&
          options.length <= 20 &&
          options.every(
            (option) =>
              option &&
              typeof option.value === "string" &&
              typeof option.label === "string" &&
              option.value.length <= 50 &&
              option.label.length <= 100,
          )
        )
          setDiscoverySources(options);
      })
      .catch(() => {})
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [isInvitationRegistration]);
  const [registrationSuccess, setRegistrationSuccess] = React.useState(false);
  const [registeredEmail, setRegisteredEmail] = React.useState("");
  const [verificationEmailSent, setVerificationEmailSent] =
    React.useState(true);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: suggestedEmail,
      password: "",
      confirmPassword: "",
    },
  });

  React.useEffect(() => {
    if (isAuthenticated) {
      navigate(redirectTo ?? "/chat", { replace: true });
    }
  }, [isAuthenticated, navigate, redirectTo]);

  const onSubmit = async (data: RegisterFormData) => {
    clearError();
    try {
      const response = await registerUser({
        name: data.name,
        email: data.email,
        password: data.password,
        invitationToken,
        discoverySource:
          !isInvitationRegistration &&
          discoverySources.some((option) => option.value === discoverySource)
            ? {
                source: discoverySource,
                ...(discoverySource === "other" && discoveryOther.trim()
                  ? { other: discoveryOther.trim() }
                  : {}),
              }
            : undefined,
      });
      productAnalytics.track("sign_up", { method: "email" });
      setRegisteredEmail(data.email);
      setVerificationEmailSent(response.verificationEmailSent);
      setRegistrationSuccess(true);
    } catch {
      // Error is handled by auth context
    }
  };

  if (registrationSuccess) {
    return (
      <AuthPageShell variant="register">
        {!isInvitationRegistration && <SignupSteps current={2} />}
        <div
          className="mt-9 flex flex-col items-center text-center"
          aria-live="polite"
        >
          <div className="relative mb-7">
            <div
              className="absolute inset-0 scale-150 rounded-full bg-brand-500/10"
              aria-hidden="true"
            />
            <span
              className={`relative grid h-16 w-16 place-items-center rounded-2xl ${
                verificationEmailSent
                  ? "bg-[#e4f6f2] text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                  : "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300"
              }`}
            >
              {verificationEmailSent ? (
                <MailCheck aria-hidden="true" className="h-8 w-8" />
              ) : (
                <CircleAlert aria-hidden="true" className="h-8 w-8" />
              )}
            </span>
          </div>
          <h1 className="text-3xl font-semibold tracking-[-0.02em] text-slate-950 text-balance sm:text-4xl dark:text-dark-text-primary">
            {verificationEmailSent
              ? t("auth.verifyEmailTitle", "Verify your email to continue")
              : t(
                  "auth.emailDeliveryFailedTitle",
                  "Account created, but email delivery failed",
                )}
          </h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-slate-600 dark:text-dark-text-secondary">
            {verificationEmailSent ? (
              <Trans
                i18nKey="auth.verificationSentTo"
                values={{ email: registeredEmail }}
                defaults="We sent a verification link to <strong>{{email}}</strong>. Open it to activate your Converra account."
                components={{
                  strong: (
                    <strong className="break-all font-semibold text-slate-900 dark:text-dark-text-primary" />
                  ),
                }}
              />
            ) : (
              <Trans
                i18nKey="auth.verificationFailedTo"
                values={{ email: registeredEmail }}
                defaults="We could not send the verification link to <strong>{{email}}</strong>. Sign in with your new credentials to retry delivery."
                components={{
                  strong: (
                    <strong className="break-all font-semibold text-slate-900 dark:text-dark-text-primary" />
                  ),
                }}
              />
            )}
          </p>

          <div
            className={`mt-7 flex w-full items-start gap-3 rounded-2xl border p-4 text-left ${
              verificationEmailSent
                ? "border-brand-100 bg-brand-50/70 dark:border-brand-500/20 dark:bg-brand-500/[0.07]"
                : "border-amber-200 bg-amber-50 dark:border-amber-400/25 dark:bg-amber-400/[0.08]"
            }`}
          >
            {verificationEmailSent ? (
              <CheckCircle2
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300"
              />
            ) : (
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300"
              />
            )}
            <p
              className={`text-sm leading-5 ${
                verificationEmailSent
                  ? "text-brand-950/75 dark:text-brand-50/70"
                  : "text-amber-950/80 dark:text-amber-100/80"
              }`}
            >
              {verificationEmailSent
                ? t(
                    "auth.verificationHint",
                    "The link may take a minute to arrive. Check your spam folder if you don't see it.",
                  )
                : t(
                    "auth.deliveryFailedHint",
                    "Your account was kept safely. The sign-in page can send a fresh link after checking your password.",
                  )}
            </p>
          </div>

          <Button
            asChild
            size="lg"
            className="mt-7 h-12 w-full rounded-xl brand-fill text-white shadow-lg shadow-brand-700/15"
          >
            <Link
              to={buildPostRegistrationLoginUrl(redirectTo, registeredEmail)}
            >
              {verificationEmailSent
                ? t("auth.continueToSignIn", "Continue to sign in")
                : t("auth.goToSignInRetry", "Go to sign in and retry")}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </AuthPageShell>
    );
  }

  if (site?.signupsOpen === false && !isInvitationRegistration) {
    return (
      <AuthPageShell variant="register">
        <h1 className="text-3xl font-semibold">
          {t("auth.signupsClosedTitle", "New sign-ups are closed right now")}
        </h1>
        <p className="mt-3 text-slate-600 dark:text-dark-text-secondary">
          {t(
            "auth.signupsClosedBody",
            "Write to us and we will set up an account for your team.",
          )}
        </p>
        <Button asChild size="lg" className="mt-7 h-12 w-full rounded-xl">
          <Link to="/contact">{t("auth.contactUs", "Contact us")}</Link>
        </Button>
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell variant="register">
      {!isInvitationRegistration && <SignupSteps current={1} />}
      <div>
        <h1 className="text-3xl font-semibold tracking-[-0.02em] text-slate-950 text-balance sm:text-4xl dark:text-dark-text-primary">
          {isInvitationRegistration
            ? t("auth.invitationRegisterTitle", "Create your account to join")
            : t("auth.registerTitle", "Bring your team into one inbox")}
        </h1>
        <p className="mt-3 max-w-lg text-base leading-relaxed text-slate-600 dark:text-dark-text-secondary">
          {isInvitationRegistration
            ? t(
                "auth.invitationRegisterSubtitle",
                "Verify the invited email and we'll add you to the workspace automatically.",
              )
            : t(
                "auth.registerSubtitle",
                "Set up your account and start turning customer conversations into coordinated teamwork.",
              )}
        </p>

        <form
          onSubmit={handleSubmit(onSubmit)}
          className="mt-8 space-y-5 [&_input]:h-12 [&_input]:text-base [&_input]:rounded-xl [&_input]:px-3.5"
          aria-busy={isLoading}
          noValidate
        >
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-5 text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <div className="grid gap-5 sm:grid-cols-2">
            <FormField
              label={t("auth.fullName", "Full name")}
              id="name"
              type="text"
              placeholder={t("auth.fullNamePlaceholder", "Your name")}
              registration={register("name")}
              error={errors.name}
              autoComplete="name"
              autoFocus
            />

            <FormField
              label={t("auth.workEmail", "Work email")}
              id="email"
              type="email"
              placeholder="you@company.com"
              registration={register("email")}
              error={errors.email}
              autoComplete="email"
            />
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <FormField
              label={t("auth.password", "Password")}
              id="password"
              type="password"
              placeholder={t(
                "auth.passwordMinPlaceholder",
                "At least 8 characters",
              )}
              registration={register("password")}
              error={errors.password}
              autoComplete="new-password"
              hint={t("auth.passwordHint", "Use 8 or more characters.")}
              showPasswordToggle
            />

            <FormField
              label={t("auth.confirmPasswordLabel", "Confirm password")}
              id="confirmPassword"
              type="password"
              placeholder={t(
                "auth.confirmPasswordPlaceholder",
                "Repeat your password",
              )}
              registration={register("confirmPassword")}
              error={errors.confirmPassword}
              autoComplete="new-password"
              showPasswordToggle
            />
          </div>

          <PasswordStrength password={watch("password")} />

          {!isInvitationRegistration && discoverySources.length > 0 && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="discovery-source"
                  className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-dark-text-secondary"
                >
                  {t("auth.discoverySource", "How did you hear about us?")}{" "}
                  <span className="font-normal text-slate-500 dark:text-dark-text-secondary">
                    {t("auth.optional", "(optional)")}
                  </span>
                </label>
                <Select
                  value={discoverySource || EMPTY_SELECT_VALUE}
                  onValueChange={(selectedValue) => {
                    const value =
                      selectedValue === EMPTY_SELECT_VALUE ? "" : selectedValue;
                    setDiscoverySource(value);
                    setDiscoveryOther("");
                  }}
                  disabled={isLoading}
                >
                  <SelectTrigger id="discovery-source" className="h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={EMPTY_SELECT_VALUE}>
                      {t("auth.discoverySourcePlaceholder", "Select an option")}
                    </SelectItem>
                    {discoverySources.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {discoverySource === "other" && (
                <div>
                  <label
                    htmlFor="discovery-other"
                    className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-dark-text-secondary"
                  >
                    {t(
                      "auth.discoveryOther",
                      "Where did you hear about us? (optional)",
                    )}
                  </label>
                  <input
                    id="discovery-other"
                    type="text"
                    value={discoveryOther}
                    onChange={(event) => setDiscoveryOther(event.target.value)}
                    maxLength={200}
                    disabled={isLoading}
                    autoComplete="off"
                    className="w-full border text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:text-dark-text-primary"
                  />
                </div>
              )}
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            className="h-12 w-full rounded-xl brand-fill text-white shadow-lg shadow-brand-700/15"
            disabled={isLoading}
          >
            {isLoading ? (
              <>
                <LoaderCircle aria-hidden="true" className="animate-spin" />
                {t("auth.creatingAccount", "Creating your account…")}
              </>
            ) : (
              <>
                {t("auth.createAccountAction", "Create account")}
                <ArrowRight aria-hidden="true" />
              </>
            )}
          </Button>
        </form>

        <p className="mt-4 text-center text-sm text-slate-600 dark:text-dark-text-secondary">
          <Trans
            i18nKey="auth.agreeToTerms"
            defaults="By creating an account you accept the <terms>terms</terms> and <privacy>privacy policy</privacy>."
            components={{
              terms: (
                <Link
                  to="/terms"
                  target="_blank"
                  className="font-semibold underline underline-offset-4"
                />
              ),
              privacy: (
                <Link
                  to="/privacy"
                  target="_blank"
                  className="font-semibold underline underline-offset-4"
                />
              ),
            }}
          />
        </p>

        <p className="mt-6 text-center text-sm text-slate-600 dark:text-dark-text-secondary">
          {t("auth.alreadyHaveAccount", "Already have an account?")}{" "}
          <Link
            to={buildAuthUrl("/login", redirectTo, suggestedEmail)}
            className="rounded-sm font-semibold text-brand-700 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:text-brand-300 dark:focus-visible:ring-offset-dark-elevated"
          >
            {t("auth.signInAction", "Sign in")}
          </Link>
        </p>
      </div>
    </AuthPageShell>
  );
}
