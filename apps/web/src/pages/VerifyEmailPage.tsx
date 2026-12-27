import { AlertCircle, CheckCircle2, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { AuthPageShell, SignupSteps } from "../components/auth/AuthPageShell";
import { Button } from "../components/ui/button";
import { verifyEmail } from "../lib/api";
import { buildAuthUrl } from "../lib/auth-redirect";
import { workspacePath } from "../lib/workspace-routes";

type VerificationState = "loading" | "success" | "error";

export function VerifyEmailPage() {
  const { t } = useTranslation();

  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const invitationToken = searchParams.get("invitation") || undefined;
  const started = useRef(false);
  const [state, setState] = useState<VerificationState>("loading");
  const [message, setMessage] = useState("Verifying your email address…");
  const [loginUrl, setLoginUrl] = useState("/login");

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    if (!token) {
      setState("error");
      setMessage("This verification link is incomplete.");
      return;
    }

    verifyEmail(token, invitationToken)
      .then((result) => {
        setState("success");
        if (result.invitationAccepted && result.companyId) {
          setMessage(
            t(
              "verify.joinedWorkspace",
              "Your email is verified and you've joined the workspace. Sign in to continue.",
            ),
          );
          setLoginUrl(
            buildAuthUrl(
              "/login",
              workspacePath(result.companyId),
              result.user.email,
            ),
          );
          return;
        }
        setMessage(
          invitationToken
            ? t(
                "verify.invitationUnavailable",
                "Your email is verified. The invitation is no longer available, but you can still sign in.",
              )
            : t(
                "verify.verificationComplete",
                "Your email is verified. Your workspace is ready when you are.",
              ),
        );
        setLoginUrl(buildAuthUrl("/login", null, result.user.email));
      })
      .catch((error) => {
        setState("error");
        setMessage(
          error instanceof Error
            ? error.message
            : t(
                "verify.invalidLink",
                "This verification link is invalid or has expired.",
              ),
        );
      });
  }, [invitationToken, t, token]);

  const Icon =
    state === "loading"
      ? LoaderCircle
      : state === "success"
        ? CheckCircle2
        : AlertCircle;

  return (
    <AuthPageShell variant="register">
      {!invitationToken && (
        <SignupSteps current={state === "success" ? 3 : 2} />
      )}
      <div className="py-4 text-center">
        <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-300">
          {state === "loading" ? (
            <Icon className="animate-spin" size={32} />
          ) : (
            <Icon size={34} />
          )}
        </div>
        <h1 className="text-3xl font-semibold text-gray-900 dark:text-dark-text-primary">
          {state === "loading"
            ? t("verify.oneMoment", "One moment")
            : state === "success"
              ? t("verify.emailVerified", "Email verified")
              : t("verify.linkUnavailable", "Link unavailable")}
        </h1>
        <p className="mt-3 text-gray-600 dark:text-dark-text-secondary">
          {message}
        </p>

        {state !== "loading" && (
          <Button asChild className="mt-7 h-12 w-full rounded-xl text-base">
            <Link to={loginUrl}>
              {state === "success"
                ? t("auth.continueToSignIn", "Continue to sign in")
                : t("auth.backToSignIn", "Back to sign in")}
            </Link>
          </Button>
        )}
      </div>
    </AuthPageShell>
  );
}
