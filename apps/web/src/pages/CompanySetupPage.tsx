import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  Building2,
  Check,
  CircleAlert,
  ImagePlus,
  LoaderCircle,
  LogOut,
  Upload,
  UsersRound,
  X,
} from "lucide-react";
import * as React from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { AuthPageShell, SignupSteps } from "../components/auth/AuthPageShell";
import { Button } from "../components/ui/button";
import { FormField } from "../components/ui/form-field";
import { useAuth } from "../contexts/auth-context";
import { useWorkspace } from "../contexts/workspace-context";
import { useCreateCompany } from "../hooks/useTeam";
import { useTrialLeft } from "../lib/api/billing";
import { getWorkspaceBillingUrl } from "../lib/billing-url";
import {
  type CompanySetupFormData,
  companySetupSchema,
} from "../lib/schemas/auth";
import {
  prepareWorkspaceLogo,
  validateWorkspaceLogo,
  WORKSPACE_LOGO_INPUT_BYTES,
  WORKSPACE_LOGO_SIZE,
} from "../lib/workspace-logo";
import { workspacePath } from "../lib/workspace-routes";

function workspaceMonogram(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "WA";
  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

export function CompanySetupPage() {
  const { t } = useTranslation();

  const navigate = useNavigate();
  const { logout } = useAuth();
  const { refreshWorkspaces, switchWorkspace } = useWorkspace();
  const createCompany = useCreateCompany();
  const { data: trialLeft } = useTrialLeft();
  const logoInputRef = React.useRef<HTMLInputElement>(null);
  const [logoDataUrl, setLogoDataUrl] = React.useState<string | null>(null);
  const [logoError, setLogoError] = React.useState<string | null>(null);
  const [isProcessingLogo, setIsProcessingLogo] = React.useState(false);
  const [isDraggingLogo, setIsDraggingLogo] = React.useState(false);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<CompanySetupFormData>({
    resolver: zodResolver(companySetupSchema),
    defaultValues: {
      name: "",
      description: "",
    },
  });

  const workspaceName = watch("name");
  const description = watch("description") ?? "";
  const previewName = workspaceName.trim() || "Your workspace";
  const previewDescription =
    description.trim() ||
    "A shared place for your team to manage every customer conversation.";

  const handleLogo = async (file?: File) => {
    if (!file) return;
    const validationError = validateWorkspaceLogo(file);
    if (validationError) {
      setLogoError(validationError);
      return;
    }

    setLogoError(null);
    setIsProcessingLogo(true);
    try {
      setLogoDataUrl(await prepareWorkspaceLogo(file));
    } catch (error) {
      setLogoError(
        error instanceof Error
          ? error.message
          : t("settings.logoProcessFailed", "Could not process this logo"),
      );
    } finally {
      setIsProcessingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  };

  const removeLogo = () => {
    setLogoDataUrl(null);
    setLogoError(null);
    if (logoInputRef.current) logoInputRef.current.value = "";
  };

  const onSubmit = (data: CompanySetupFormData) => {
    const trimmedDescription = data.description?.trim();
    createCompany.mutate(
      {
        name: data.name.trim(),
        ...(trimmedDescription ? { description: trimmedDescription } : {}),
        ...(logoDataUrl ? { logoDataUrl } : {}),
      },
      {
        onSuccess: async (created) => {
          await refreshWorkspaces();
          await switchWorkspace(created.id);
          const billingUrl = getWorkspaceBillingUrl(created.id, {
            onboarding: true,
          });
          // Private Cloud deployments use the configured billing destination to
          // present the post-setup start choice. OSS remains unaware of plans,
          // prices, trial policy, and payment providers.
          if (billingUrl) {
            window.location.assign(billingUrl);
            return;
          }
          // Without a trial a plan comes first. Otherwise the overview guides
          // the new workspace to its first order.
          navigate(
            workspacePath(
              created.id,
              trialLeft === false ? "billing" : "sales",
            ),
            { replace: true },
          );
        },
      },
    );
  };

  const isBusy = createCompany.isPending || isProcessingLogo;

  return (
    <AuthPageShell
      variant="setup"
      action={
        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold hover:bg-brand-600/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
        >
          <LogOut aria-hidden="true" className="h-4 w-4" />
          <span className="sr-only sm:not-sr-only">
            {t("nav.signOut", "Sign out")}
          </span>
        </button>
      }
      aside={
        <>
          <h2 className="max-w-md text-4xl font-semibold leading-[1.08] tracking-[-0.02em] text-balance">
            {t(
              "setup.previewHeadline",
              "Make the right inbox instantly recognizable.",
            )}
          </h2>
          <p className="mt-4 max-w-md text-lg text-slate-700 dark:text-dark-text-secondary">
            {t(
              "setup.previewBody",
              "Your name, description, and logo help teammates switch contexts without losing focus.",
            )}
          </p>

          <div className="glass mt-8 rounded-3xl p-6">
            <div className="flex items-center gap-4">
              <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl brand-fill text-lg font-bold tracking-wide text-white shadow-lg shadow-black/10">
                {logoDataUrl ? (
                  <img
                    src={logoDataUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  workspaceMonogram(previewName)
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-semibold tracking-[-0.02em]">
                  {previewName}
                </p>
                <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-600 dark:text-dark-text-secondary">
                  {previewDescription}
                </p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-brand-600/10 dark:bg-white/[0.06] p-3">
                <UsersRound
                  aria-hidden="true"
                  className="h-4 w-4 text-brand-600 dark:text-brand-300"
                />
                <p className="mt-3 text-xs font-semibold">
                  {t("setup.inviteYourTeam", "Invite your team")}
                </p>
                <p className="mt-1 text-[0.68rem] text-slate-600 dark:text-dark-text-secondary">
                  {t("setup.addMembersAfter", "Add members after setup")}
                </p>
              </div>
              <div className="rounded-xl bg-brand-600/10 dark:bg-white/[0.06] p-3">
                <Building2
                  aria-hidden="true"
                  className="h-4 w-4 text-brand-600 dark:text-brand-300"
                />
                <p className="mt-3 text-xs font-semibold">
                  {t("setup.privateWorkspace", "Private workspace")}
                </p>
                <p className="mt-1 text-[0.68rem] text-slate-600 dark:text-dark-text-secondary">
                  {t("setup.separateData", "Separate data and access")}
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2.5 rounded-xl bg-brand-600/10 dark:bg-brand-400/15 px-3 py-2.5 text-xs text-brand-800 dark:text-brand-200">
              <Check aria-hidden="true" className="h-4 w-4" />
              {t(
                "setup.readyForConnection",
                "Ready for your first WhatsApp connection",
              )}
            </div>
          </div>
        </>
      }
    >
      <SignupSteps current={3} />
      <h1 className="text-3xl font-semibold tracking-[-0.02em] text-slate-950 text-balance sm:text-4xl dark:text-dark-text-primary">
        {t("setup.title", "Give your workspace an identity")}
      </h1>
      <p className="mt-3 max-w-lg text-base leading-relaxed text-slate-600 dark:text-dark-text-secondary">
        {t(
          "setup.subtitle",
          "Help teammates recognize the right inbox at a glance. You can start with just a name, or add more context now.",
        )}
      </p>

      {trialLeft === false && (
        <p className="mt-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
          Your account has used its free trial. This workspace needs its own
          plan, and it is read-only until you pay for one.
        </p>
      )}

      {createCompany.error && (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-5 text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {createCompany.error instanceof Error
              ? createCompany.error.message
              : t("setup.createFailed", "Failed to create workspace")}
          </span>
        </div>
      )}

      <form
        onSubmit={handleSubmit(onSubmit)}
        className="mt-8 space-y-6 [&_input]:h-12 [&_input]:rounded-xl [&_input]:text-base"
        aria-busy={isBusy}
        noValidate
      >
        <fieldset disabled={isBusy}>
          <legend className="mb-2 text-sm font-semibold text-slate-700 dark:text-dark-text-secondary">
            Workspace logo{" "}
            <span className="font-normal text-slate-400">(optional)</span>
          </legend>

          <div
            className={`relative rounded-2xl border border-dashed p-3 transition-colors ${
              logoError
                ? "border-red-400 bg-red-50/40 dark:bg-red-950/10"
                : isDraggingLogo
                  ? "border-brand-600 bg-[#e7f7f3] dark:bg-brand-500/10"
                  : "border-slate-300 bg-slate-50/70 hover:border-[#76b6a7] hover:bg-[#f0f8f6] dark:border-dark-border dark:bg-dark-tertiary/45 dark:hover:border-brand-400/50"
            }`}
            onDragEnter={(event) => {
              event.preventDefault();
              setIsDraggingLogo(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node))
                setIsDraggingLogo(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setIsDraggingLogo(false);
              void handleLogo(event.dataTransfer.files[0]);
            }}
          >
            <input
              ref={logoInputRef}
              id="workspace-logo"
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.gif,.avif,image/png,image/jpeg,image/webp,image/gif,image/avif"
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => void handleLogo(event.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              className="flex w-full cursor-pointer items-center gap-4 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:focus-visible:ring-brand-400"
            >
              <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-[#dcefeb] text-brand-700 shadow-sm dark:bg-brand-500/15 dark:text-brand-300">
                {isProcessingLogo ? (
                  <LoaderCircle
                    aria-label={t("setup.processingLogo", "Processing logo")}
                    className="h-6 w-6 animate-spin"
                  />
                ) : logoDataUrl ? (
                  <img
                    src={logoDataUrl}
                    alt={t("setup.logoPreviewAlt", "Workspace logo preview")}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <ImagePlus aria-hidden="true" className="h-6 w-6" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-dark-text-primary">
                  <Upload aria-hidden="true" className="h-4 w-4" />
                  {logoDataUrl
                    ? t("setup.chooseDifferentLogo", "Choose a different logo")
                    : t("setup.uploadLogo", "Upload logo")}
                </span>
                <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-dark-text-tertiary">
                  {t("setup.logoHint", {
                    defaultValue:
                      "PNG, JPEG, WebP, GIF, or AVIF · max {{mb}} MB · automatically cropped to {{size}} × {{size}}",
                    mb: WORKSPACE_LOGO_INPUT_BYTES / 1024 / 1024,
                    size: WORKSPACE_LOGO_SIZE,
                  })}
                </span>
                {logoDataUrl && !isProcessingLogo && (
                  <span className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300">
                    <Check aria-hidden="true" className="h-3.5 w-3.5" />
                    {t("setup.logoReady", "Logo ready")}
                  </span>
                )}
              </span>
            </button>
            {logoDataUrl && !isProcessingLogo && (
              <button
                type="button"
                onClick={removeLogo}
                className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-white hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-dark-secondary"
                aria-label={t("setup.removeLogo", "Remove workspace logo")}
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>
          {logoError && (
            <p
              role="alert"
              className="mt-1.5 flex items-start gap-1.5 text-xs font-medium leading-4 text-red-600 dark:text-red-400"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-px h-3.5 w-3.5 shrink-0"
              />
              {logoError}
            </p>
          )}
        </fieldset>

        <FormField
          label={t("settings.workspaceName", "Workspace name")}
          id="companyName"
          type="text"
          placeholder={t("setup.namePlaceholder", "Northwind Support")}
          registration={register("name")}
          error={errors.name}
          autoComplete="organization"
          autoFocus
          disabled={isBusy}
        />

        <div className="group">
          <div className="mb-1.5 flex items-center justify-between gap-4">
            <label
              htmlFor="companyDescription"
              className={`text-sm font-semibold transition-colors group-focus-within:text-brand-700 dark:group-focus-within:text-brand-300 ${
                errors.description
                  ? "text-red-600 dark:text-red-400"
                  : "text-slate-700 dark:text-dark-text-secondary"
              }`}
            >
              {t("settings.description", "Description")}{" "}
              <span className="font-normal text-slate-400">
                {t("setup.optional", "(optional)")}
              </span>
            </label>
            <span className="text-[0.68rem] tabular-nums text-slate-400">
              {description.length}/280
            </span>
          </div>
          <textarea
            id="companyDescription"
            rows={3}
            maxLength={280}
            placeholder={t(
              "settings.descriptionPlaceholder",
              "What does this team handle?",
            )}
            disabled={isBusy}
            aria-invalid={errors.description ? "true" : "false"}
            aria-describedby={
              errors.description ? "companyDescription-error" : undefined
            }
            className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm leading-5 text-slate-900 shadow-sm transition-[border-color,box-shadow,background-color] duration-200 placeholder:text-slate-400 hover:border-slate-400 focus:border-brand-600 focus:outline-none focus:ring-[3px] focus:ring-brand-500/20 aria-invalid:border-red-500 aria-invalid:bg-red-50/35 aria-invalid:focus:border-red-500 aria-invalid:focus:ring-red-500/15 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60 dark:border-dark-border dark:bg-dark-tertiary dark:text-dark-text-primary dark:placeholder:text-dark-text-tertiary dark:hover:border-slate-500 dark:focus:border-brand-400 dark:focus:ring-brand-500/15 dark:aria-invalid:border-red-500 dark:aria-invalid:bg-red-950/10"
            {...register("description")}
          />
          {errors.description && (
            <p
              id="companyDescription-error"
              role="alert"
              className="mt-1.5 flex items-start gap-1.5 text-xs font-medium leading-4 text-red-600 dark:text-red-400"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-px h-3.5 w-3.5 shrink-0"
              />
              {errors.description.message}
            </p>
          )}
        </div>

        <Button
          type="submit"
          size="lg"
          className="h-12 w-full rounded-xl brand-fill text-white shadow-lg shadow-brand-700/15"
          disabled={isBusy}
        >
          {createCompany.isPending ? (
            <>
              <LoaderCircle aria-hidden="true" className="animate-spin" />
              {t("setup.creatingWorkspace", "Creating workspace…")}
            </>
          ) : isProcessingLogo ? (
            <>
              <LoaderCircle aria-hidden="true" className="animate-spin" />
              {t("setup.preparingLogo", "Preparing logo…")}
            </>
          ) : (
            <>
              {t("setup.createWorkspace", "Create workspace")}
              <ArrowRight aria-hidden="true" />
            </>
          )}
        </Button>
      </form>

      <p className="mt-5 text-sm text-slate-600 dark:text-dark-text-secondary">
        {t(
          "setup.visibilityNote",
          "Workspace details are visible only to invited team members.",
        )}
      </p>
    </AuthPageShell>
  );
}
