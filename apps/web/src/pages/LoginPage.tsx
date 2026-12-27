import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert, LoaderCircle, MailCheck } from "lucide-react";
import * as React from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { AuthPageShell } from "../components/auth/AuthPageShell";
import { Button } from "../components/ui/button";
import { FormField } from "../components/ui/form-field";
import { useAuth } from "../contexts/auth-context";
import { useWorkspace } from "../contexts/workspace-context";
import { resendVerification } from "../lib/api";
import {
  buildAuthUrl,
  getAuthRedirectFromState,
  getInvitationTokenFromRedirect,
  getSafeAuthRedirect,
} from "../lib/auth-redirect";
import { isEmailVerificationRequiredError } from "../lib/email-verification";
import { productAnalytics } from "../lib/product-analytics";
import { type LoginFormData, loginSchema } from "../lib/schemas";
import { workspacePath } from "../lib/workspace-routes";

export function LoginPage() {
  const { t } = useTranslation();

  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const redirectTo =
    getSafeAuthRedirect(searchParams.get("redirect")) ??
    getAuthRedirectFromState(location.state);
  const invitationToken = getInvitationTokenFromRedirect(redirectTo);
  const suggestedEmail = searchParams.get("email") ?? "";
  const { login, isLoading, error, clearError, isAuthenticated } = useAuth();
  const {
    activeWorkspaceId,
    isLoading: isWorkspaceLoading,
    needsWorkspaceSetup,
    needsWorkspaceChoice,
  } = useWorkspace();

  const [verificationRequired, setVerificationRequired] = React.useState(false);
  const [isResending, setIsResending] = React.useState(false);
  const [resendMessage, setResendMessage] = React.useState<string | null>(null);
  const [resendError, setResendError] = React.useState<string | null>(null);

  const {
    register,
    getValues,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: suggestedEmail,
      password: "",
    },
  });
  const currentEmail = watch("email");

  // Return users to the invitation (or other protected destination) after
  // login. An invitation can be accepted before the user has any company.
  React.useEffect(() => {
    if (!isAuthenticated || isWorkspaceLoading) return;
    if (redirectTo) {
      navigate(redirectTo, { replace: true });
    } else if (needsWorkspaceSetup) {
      navigate("/company-setup", { replace: true });
    } else if (needsWorkspaceChoice || !activeWorkspaceId) {
      navigate("/workspaces", { replace: true });
    } else {
      navigate(workspacePath(activeWorkspaceId), { replace: true });
    }
  }, [
    activeWorkspaceId,
    isAuthenticated,
    isWorkspaceLoading,
    navigate,
    needsWorkspaceChoice,
    needsWorkspaceSetup,
    redirectTo,
  ]);

  const onSubmit = async (data: LoginFormData) => {
    clearError();
    setVerificationRequired(false);
    setResendMessage(null);
    setResendError(null);
    try {
      await login(data.email, data.password);
      productAnalytics.track("login", { method: "email" });
    } catch (loginError) {
      if (isEmailVerificationRequiredError(loginError)) {
        setVerificationRequired(true);
      }
    }
  };

  const resendVerificationEmail = async () => {
    const { email, password } = getValues();
    setIsResending(true);
    setResendMessage(null);
    setResendError(null);
    try {
      const response = await resendVerification(
        email,
        password,
        invitationToken,
      );
      setResendMessage(response.message);
    } catch (resendFailure) {
      setResendError(
        resendFailure instanceof Error
          ? resendFailure.message
          : t(
              "auth.resendVerificationFailed",
              "Could not resend the verification email",
            ),
      );
    } finally {
      setIsResending(false);
    }
  };

  const clearLoginFeedback = () => {
    if (error) clearError();
    if (verificationRequired) setVerificationRequired(false);
    setResendMessage(null);
    setResendError(null);
  };

  return (
    <AuthPageShell variant="login">
      <h1 className="text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">
        {t("auth.welcomeBack", "Welcome back")}
      </h1>
      <p className="mt-2 text-base text-slate-600 dark:text-dark-text-secondary">
        {t("auth.loginIntro", "Sign in to open your workspace.")}
      </p>

      {error && (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-5 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p>{error}</p>
            {verificationRequired && (
              <button
                type="button"
                onClick={resendVerificationEmail}
                disabled={isResending || Boolean(resendMessage)}
                className="mt-2 inline-flex items-center gap-1.5 font-semibold text-brand-700 underline-offset-4 hover:underline disabled:opacity-60 dark:text-brand-300"
              >
                {isResending ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <MailCheck className="h-3.5 w-3.5" />
                )}
                {isResending
                  ? t("auth.sending", "Sending…")
                  : t("auth.resendVerification", "Resend verification email")}
              </button>
            )}
            {resendMessage && (
              <p className="mt-2 font-medium text-brand-700 dark:text-brand-300">
                {resendMessage}
              </p>
            )}
            {resendError && <p className="mt-2">{resendError}</p>}
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit(onSubmit)}
        onChange={clearLoginFeedback}
        className="mt-7 space-y-5 [&_input]:h-12 [&_input]:rounded-xl [&_input]:px-3.5 [&_input]:text-base"
        aria-busy={isLoading}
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
        <div>
          <FormField
            label={t("auth.password", "Password")}
            id="password"
            type="password"
            registration={register("password")}
            error={errors.password}
            autoComplete="current-password"
            showPasswordToggle
          />
          <p className="mt-2 text-right text-sm">
            <Link
              to={buildAuthUrl("/forgot-password", redirectTo, currentEmail)}
              className="rounded-sm font-semibold text-brand-700 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:text-brand-300"
            >
              {t("auth.forgotPasswordLink", "Forgot password?")}
            </Link>
          </p>
        </div>
        <Button
          type="submit"
          size="lg"
          disabled={isLoading}
          className="h-12 w-full rounded-xl text-base font-semibold shadow-lg shadow-brand-700/20"
        >
          {isLoading ? (
            <>
              <LoaderCircle className="animate-spin" />
              {t("auth.signingIn", "Signing in…")}
            </>
          ) : (
            t("auth.signInAction", "Sign in")
          )}
        </Button>
      </form>

      <p className="mt-7 text-center text-base text-slate-600 dark:text-dark-text-secondary">
        {t("auth.newHere", "New to Converra?")}{" "}
        <Link
          to={buildAuthUrl("/register", redirectTo, currentEmail)}
          className="rounded-sm font-semibold text-brand-700 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:text-brand-300"
        >
          {t("auth.startTrial", "Start a free trial")}
        </Link>
      </p>
    </AuthPageShell>
  );
}
