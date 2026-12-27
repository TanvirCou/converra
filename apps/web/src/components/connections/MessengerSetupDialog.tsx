import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Save,
  ShieldCheck,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiRequestError } from "@/lib/api/client";
import {
  checkMetaAppSettings,
  deleteMetaAppSettings,
  getMetaAppSettings,
  getMetaLoginUrl,
  type MetaAppSettings,
  type MetaChannel,
  saveMetaAppSettings,
} from "@/lib/api/meta-app";
import { cn } from "@/lib/utils";
import { InstagramMark, MessengerMark } from "./channel-icons";

const QUERY_KEY = ["meta-app-settings"] as const;

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError && error.message) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function CopyField({
  id,
  label,
  value,
  secret = false,
}: {
  id: string;
  label: string;
  value: string;
  secret?: boolean;
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(!secret);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold">
        {label}
      </Label>
      <div className="flex gap-2">
        <Input
          id={id}
          readOnly
          value={shown ? value : "•".repeat(24)}
          className="min-w-0 flex-1 font-mono text-xs"
          onFocus={(event) => shown && event.currentTarget.select()}
        />
        {secret && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setShown((value) => !value)}
            aria-label={
              shown
                ? t("messengerApp.hide", "Hide")
                : t("messengerApp.show", "Show")
            }
          >
            {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => {
            void navigator.clipboard.writeText(value);
            toast.success(t("messengerApp.copied", "Copied"));
          }}
          aria-label={t("messengerApp.copy", "Copy")}
        >
          <Copy className="size-4" />
        </Button>
      </div>
    </div>
  );
}

/**
 * One step of the setup. Finished steps show a tick and fold away; the ones
 * that still need doing start open, so the modal reads top to bottom as a
 * checklist the first time and stays short once Messenger is running.
 */
function StepCard({
  number,
  title,
  done = false,
  defaultOpen = false,
  children,
}: {
  number: number;
  title: string;
  done?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className={cn(
        "group rounded-xl border bg-white dark:bg-white/[0.02]",
        done
          ? "border-brand-200 dark:border-brand-900/40"
          : "border-[#d5eae5] dark:border-dark-border",
      )}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
        <span
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
            done
              ? "bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300"
              : "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
          )}
        >
          {done ? <CheckCircle2 className="size-4" /> : number}
        </span>
        <span className="min-w-0 flex-1 text-sm font-semibold text-slate-800 dark:text-dark-text-primary">
          {title}
        </span>
        <ChevronDown className="size-4 shrink-0 text-[#637571] transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-[#edf6f4] px-4 py-4 text-xs leading-5 text-[#4b5d59] dark:border-dark-border dark:text-dark-text-secondary">
        {children}
      </div>
    </details>
  );
}

/** A numbered instruction list inside a step. */
function Instructions({ items }: { items: ReactNode[] }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-4">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ol>
  );
}

function Path({ children }: { children: ReactNode }) {
  return (
    <span className="rounded bg-slate-100 px-1 py-px font-medium text-slate-800 dark:bg-white/10 dark:text-dark-text-primary">
      {children}
    </span>
  );
}

function ExternalLinkText({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-0.5 font-medium text-[#0084FF] hover:underline"
    >
      {children}
      <ExternalLink className="size-3" />
    </a>
  );
}

/**
 * Connecting Messenger or Instagram, in one modal: the workspace's Meta app (once), its
 * webhook details, and the Facebook login that picks Pages. Opened from the
 * channel picker and from a Messenger Page's menu, so the connections page
 * lists accounts instead of carrying a setup form forever.
 *
 * The app secret is write-only: after saving, only its last four characters
 * are ever shown.
 */
export function MessengerSetupDialog({
  channel = "messenger",
  open,
  onOpenChange,
  connectedPageCount = 0,
}: {
  /** Both networks use the same Meta app; the steps around it differ. */
  channel?: MetaChannel;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pages or Instagram accounts already connected, to tick that step. */
  connectedPageCount?: number;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: getMetaAppSettings,
    retry: false,
    enabled: open,
  });
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [checkResult, setCheckResult] = useState<string | null>(null);

  useEffect(() => {
    if (data?.configured) setAppId(data.appId);
  }, [data]);

  const onSaved = (settings: MetaAppSettings) => {
    queryClient.setQueryData(QUERY_KEY, settings);
    setAppSecret("");
    setShowSecret(false);
  };

  const save = useMutation({
    mutationFn: () =>
      saveMetaAppSettings({
        appId: appId.trim(),
        appSecret: appSecret.trim() || undefined,
      }),
    onSuccess: (settings) => {
      onSaved(settings);
      toast.success(
        t(
          "messengerApp.saved",
          "Meta app saved. The secret is stored encrypted.",
        ),
      );
    },
    onError: (err) =>
      toast.error(
        errorMessage(err, t("messengerApp.saveFailed", "Could not save")),
      ),
  });

  const check = useMutation({
    mutationFn: () =>
      checkMetaAppSettings({
        appId: appId.trim() || undefined,
        appSecret: appSecret.trim() || undefined,
      }),
    onSuccess: (result) =>
      setCheckResult(
        result.ok
          ? t("messengerApp.checkOk", {
              defaultValue: "Meta recognised this app: {{name}}",
              name: result.appName,
            })
          : t("messengerApp.checkFailed", {
              defaultValue: "Meta did not accept these details: {{error}}",
              error: result.error,
            }),
      ),
    onError: (err) =>
      setCheckResult(
        errorMessage(err, t("messengerApp.checkError", "Check failed")),
      ),
  });

  const login = useMutation({
    mutationFn: () => getMetaLoginUrl(channel),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (err) =>
      toast.error(
        errorMessage(
          err,
          t("messengerApp.loginFailed", "Could not start Facebook login"),
        ),
      ),
  });

  const remove = useMutation({
    mutationFn: deleteMetaAppSettings,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      setAppId("");
      setAppSecret("");
      setCheckResult(null);
      toast.success(t("messengerApp.removed", "Meta app removed"));
    },
    onError: (err) =>
      toast.error(
        errorMessage(err, t("messengerApp.removeFailed", "Could not remove")),
      ),
  });

  const configured = data?.configured === true;
  const canStore = data?.canStoreCredentials !== false;
  const secretRequired = !configured;
  const canSave =
    canStore &&
    /^[0-9]{5,32}$/.test(appId.trim()) &&
    (secretRequired ? appSecret.trim().length >= 16 : true) &&
    !save.isPending;
  const forbiddenForRole =
    error instanceof ApiRequestError && error.statusCode === 403;

  const appForm = (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="meta-app-id" className="text-xs font-semibold">
            {t("messengerApp.appId", "App ID")}
          </Label>
          <Input
            id="meta-app-id"
            inputMode="numeric"
            autoComplete="off"
            value={appId}
            onChange={(event) => {
              setAppId(event.target.value);
              setCheckResult(null);
            }}
            placeholder="123456789012345"
            disabled={!canStore}
            className="font-mono text-xs"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="meta-app-secret" className="text-xs font-semibold">
            {t("messengerApp.appSecret", "App secret")}
          </Label>
          <div className="flex gap-2">
            <Input
              id="meta-app-secret"
              type={showSecret ? "text" : "password"}
              autoComplete="new-password"
              value={appSecret}
              onChange={(event) => {
                setAppSecret(event.target.value);
                setCheckResult(null);
              }}
              placeholder={
                configured
                  ? t("messengerApp.secretSaved", {
                      defaultValue:
                        "Saved (ends in {{hint}}). Leave empty to keep it.",
                      hint: data.appSecretHint,
                    })
                  : t("messengerApp.secretPlaceholder", "Paste the app secret")
              }
              disabled={!canStore}
              className="min-w-0 flex-1 font-mono text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setShowSecret((value) => !value)}
              disabled={!canStore}
              aria-label={
                showSecret
                  ? t("messengerApp.hide", "Hide")
                  : t("messengerApp.show", "Show")
              }
            >
              {showSecret ? (
                <EyeOff className="size-4" />
              ) : (
                <Eye className="size-4" />
              )}
            </Button>
          </div>
        </div>
      </div>

      {checkResult && (
        <p className="text-xs text-[#526762] dark:text-dark-text-secondary">
          {checkResult}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {configured && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              if (
                window.confirm(
                  t(
                    "messengerApp.confirmRemove",
                    "Remove this Meta app and its secret? Remove its connected Pages first.",
                  ),
                )
              ) {
                remove.mutate();
              }
            }}
            disabled={remove.isPending}
            className="mr-auto text-red-600 hover:text-red-700"
          >
            <Trash2 className="mr-1.5 size-4" />
            {t("messengerApp.remove", "Remove")}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={() => check.mutate()}
          disabled={!canStore || check.isPending || !appId.trim()}
        >
          {check.isPending ? (
            <Loader2 className="mr-1.5 size-4 animate-spin" />
          ) : (
            <ShieldCheck className="mr-1.5 size-4" />
          )}
          {t("messengerApp.check", "Check with Meta")}
        </Button>
        <Button
          type="button"
          onClick={() => save.mutate()}
          disabled={!canSave}
          className="brand-fill text-white"
        >
          {save.isPending ? (
            <Loader2 className="mr-1.5 size-4 animate-spin" />
          ) : (
            <Save className="mr-1.5 size-4" />
          )}
          {t("messengerApp.save", "Save")}
        </Button>
      </div>
    </div>
  );

  const setup = data?.setup;
  const pagesConnected = connectedPageCount > 0;
  const copy = (id: string, label: string, value: string | undefined) =>
    value ? <CopyField id={id} label={label} value={value} /> : null;
  // Open what still needs doing: the app details until they are saved, then
  // the webhook and Page steps until a Page is connected.
  const openBeforeSave = !configured;
  const openBeforePages = configured && !pagesConnected;

  // Steps 2 to 5 set up the one Meta app both networks share.
  const appSteps = (
    <>
      <StepCard
        number={2}
        title={t("messengerSetup.create.title", "Create the Meta app")}
        defaultOpen={openBeforeSave}
      >
        <Instructions
          items={[
            <>
              {t("messengerSetup.create.open", "Open")}{" "}
              <ExternalLinkText href="https://developers.facebook.com/apps">
                My Apps
              </ExternalLinkText>{" "}
              → <Path>Create App</Path>.
            </>,
            <>
              {t("messengerSetup.create.type", "Choose the app type")}{" "}
              <Path>Business</Path>{" "}
              {t(
                "messengerSetup.create.typeOr",
                "(or the use case “Engage with customers on Messenger from Meta”). It cannot be changed later.",
              )}
            </>,
            t(
              "messengerSetup.create.details",
              "Give it a name and contact email, pick your Business Portfolio, and create it.",
            ),
            <>
              {t(
                "messengerSetup.create.products",
                "In the app dashboard, add the products",
              )}{" "}
              <Path>Messenger</Path> {t("messengerSetup.and", "and")}{" "}
              <Path>Facebook Login for Business</Path>.
            </>,
          ]}
        />
      </StepCard>

      <StepCard
        number={3}
        title={t("messengerSetup.basic.title", "Fill in App settings → Basic")}
        defaultOpen={openBeforeSave}
      >
        <p>
          {t(
            "messengerSetup.basic.intro",
            "In the Meta app, open App settings → Basic and paste these, then Save changes. Meta needs them before the app can go Live.",
          )}
        </p>
        {copy(
          "meta-app-domain",
          t("messengerSetup.basic.appDomain", "App Domains"),
          setup?.appDomain,
        )}
        {copy(
          "meta-privacy-url",
          t("messengerSetup.basic.privacy", "Privacy Policy URL"),
          setup?.privacyPolicyUrl,
        )}
        {copy(
          "meta-deletion-url",
          t(
            "messengerSetup.basic.deletion",
            "User data deletion → Data deletion instructions URL",
          ),
          setup?.dataDeletionUrl,
        )}
        <p>
          {t(
            "messengerSetup.basic.iconCategory",
            "Also upload an App icon (512–1024 px) and choose a Category, such as Business and pages.",
          )}
        </p>
        <p>
          {t(
            "messengerSetup.basic.website",
            "Then, at the bottom of the same page, click + Add platform → Website and paste this Site URL. Without it Meta ignores the App Domain and the Facebook login fails with “Can't load URL”.",
          )}
        </p>
        {copy(
          "meta-site-url",
          t("messengerSetup.basic.siteUrl", "Website → Site URL"),
          setup?.siteUrl,
        )}
        <p>{t("messengerSetup.basic.save", "Save changes.")}</p>
      </StepCard>

      <StepCard
        number={4}
        title={t(
          "messengerSetup.credentials.title",
          "Save the App ID and App Secret here",
        )}
        done={configured}
        defaultOpen={openBeforeSave}
      >
        <p>
          {t(
            "messengerSetup.credentials.intro",
            "Copy them from App settings → Basic (App Secret: Show). The secret is stored encrypted and never shown again.",
          )}
        </p>
        {appForm}
      </StepCard>

      <StepCard
        number={5}
        title={t(
          "messengerSetup.redirect.title",
          "Allow the Facebook login to return here",
        )}
        defaultOpen={openBeforeSave || openBeforePages}
      >
        <Instructions
          items={[
            <>
              {t(
                "messengerSetup.redirect.product",
                "If the left menu has no Facebook Login for Business under Products, click",
              )}{" "}
              <Path>Add Product</Path> →{" "}
              <Path>Facebook Login for Business</Path> → <Path>Set up</Path>.
            </>,
            <>
              {t("messengerSetup.redirect.open", "Open")}{" "}
              <Path>Facebook Login for Business → Settings</Path>{" "}
              {t("messengerSetup.redirect.toggles", "and turn on")}{" "}
              <Path>Client OAuth login</Path> {t("messengerSetup.and", "and")}{" "}
              <Path>Web OAuth login</Path>.
            </>,
            t(
              "messengerSetup.redirect.intro",
              "Add this to Valid OAuth Redirect URIs, exactly as shown, and Save changes.",
            ),
          ]}
        />
        {copy(
          "meta-oauth-redirect",
          t("messengerApp.redirectUrl", "OAuth redirect URI"),
          setup?.oauthRedirectUrl,
        )}
        <p>
          {t(
            "messengerSetup.redirect.blocked",
            "If Facebook still says “Can't load URL” or “URL blocked”, check step 3's App Domain and Website platform, wait a minute after saving, and try again.",
          )}
        </p>
      </StepCard>
    </>
  );

  const messengerSteps = (
    <div className="space-y-2.5">
      <StepCard
        number={1}
        title={t("messengerSetup.prepare.title", "Before you start")}
        defaultOpen={openBeforeSave}
      >
        <Instructions
          items={[
            t(
              "messengerSetup.prepare.admin",
              "A Facebook account that is an admin of the Page(s) you will connect.",
            ),
            <>
              {t(
                "messengerSetup.prepare.developer",
                "A Meta developer account (free):",
              )}{" "}
              <ExternalLinkText href="https://developers.facebook.com">
                developers.facebook.com
              </ExternalLinkText>
            </>,
            t(
              "messengerSetup.prepare.portfolio",
              "Your business's Business Portfolio in Meta Business Suite. Business Verification there is needed later to show customers' profile photos.",
            ),
          ]}
        />
      </StepCard>

      {appSteps}

      <StepCard
        number={6}
        title={t("messengerSetup.webhook.title", "Connect the webhook")}
        defaultOpen={openBeforeSave || openBeforePages}
      >
        {configured ? (
          <>
            <p>
              <Path>
                Messenger → Messenger API settings → Configure webhooks
              </Path>
              {t(
                "messengerSetup.webhook.intro",
                ": paste the Callback URL and Verify token, then Verify and save.",
              )}
            </p>
            <CopyField
              id="meta-webhook-url"
              label={t("messengerApp.callbackUrl", "Callback URL")}
              value={data.webhookUrl}
            />
            <CopyField
              id="meta-verify-token"
              label={t("messengerApp.verifyToken", "Verify token")}
              value={data.verifyToken}
              secret
            />
            <p>
              {t(
                "messengerSetup.webhook.fields",
                "Then subscribe to these webhook fields:",
              )}
            </p>
            {copy(
              "meta-webhook-fields",
              t("messengerSetup.webhook.fieldsLabel", "Webhook fields"),
              setup?.webhookFields.join(", "),
            )}
          </>
        ) : (
          <p className="text-amber-800 dark:text-amber-200">
            {t(
              "messengerSetup.webhook.saveFirst",
              "Save the App ID and App Secret (step 4) first; the Callback URL and Verify token appear here then.",
            )}
          </p>
        )}
      </StepCard>

      <StepCard
        number={7}
        title={t("messengerSetup.connect.title", "Connect your Facebook Pages")}
        done={pagesConnected}
        defaultOpen={openBeforePages}
      >
        <Instructions
          items={[
            t(
              "messengerSetup.connect.login",
              "Log in with the Facebook account that manages the Pages, tick the Pages, and allow every permission.",
            ),
            t(
              "messengerSetup.connect.pick",
              "Back here, choose the Pages to bring into the inbox. Converra subscribes them to the webhook itself; Meta's own “Generate token” button is not needed.",
            ),
          ]}
        />
        {configured && data.pagesUnavailableReason && (
          <p className="text-amber-800 dark:text-amber-200">
            {data.pagesUnavailableReason}
          </p>
        )}
        <Button
          type="button"
          onClick={() => login.mutate()}
          disabled={
            !configured ||
            login.isPending ||
            Boolean(configured && data.pagesUnavailableReason)
          }
          className="bg-[#0084FF] text-white hover:bg-[#0070d8]"
        >
          {login.isPending ? (
            <Loader2 className="mr-1.5 size-4 animate-spin" />
          ) : (
            <ExternalLink className="mr-1.5 size-4" />
          )}
          {t("messengerApp.connectPages", "Connect Facebook Pages")}
        </Button>
      </StepCard>

      <StepCard
        number={8}
        title={t("messengerSetup.live.title", "Test, then go Live")}
        defaultOpen={configured && pagesConnected}
      >
        <Instructions
          items={[
            t(
              "messengerSetup.live.dev",
              "While the app is in Development mode, Meta only delivers messages from people with a role on the app.",
            ),
            <>
              {t(
                "messengerSetup.live.tester",
                "To test, add a second Facebook account under",
              )}{" "}
              <Path>App roles → Roles → Tester</Path>
              {t(
                "messengerSetup.live.accept",
                "; it accepts the invite at developers.facebook.com/requests and then messages the Page.",
              )}
            </>,
            <>
              {t("messengerSetup.live.switch", "For real customers, switch")}{" "}
              <Path>App Mode: Development → Live</Path>{" "}
              {t(
                "messengerSetup.live.switchAfter",
                "at the top of the dashboard (step 3 must be complete).",
              )}
            </>,
          ]}
        />
      </StepCard>

      <StepCard
        number={9}
        title={t("messengerSetup.profiles.title", "Customer names and photos")}
      >
        <Instructions
          items={[
            t(
              "messengerSetup.profiles.names",
              "Names appear by themselves. A customer whose name Meta withholds shows as “Facebook user · 1234”.",
            ),
            <>
              {t(
                "messengerSetup.profiles.photos",
                "Profile photos need Advanced Access to",
              )}{" "}
              <Path>Business Asset User Profile Access</Path>{" "}
              {t(
                "messengerSetup.profiles.where",
                "(App Review → Permissions and Features). Meta asks for Business Verification of your Business Portfolio first.",
              )}
            </>,
            t(
              "messengerSetup.profiles.after",
              "Once approved, photos and missing names fill in on each customer's next message; nothing changes here.",
            ),
          ]}
        />
      </StepCard>

      <StepCard
        number={10}
        title={t("messengerSetup.tips.title", "Good to know")}
      >
        <Instructions
          items={[
            t(
              "messengerSetup.tips.window",
              "Messenger allows replies only within 24 hours of the customer's last message. After that, the customer has to write again.",
            ),
            t(
              "messengerSetup.tips.instantReply",
              "When the AI answers, turn off Instant Reply and Away message in Meta Business Suite: a reply from the Page's inbox pauses the AI for that customer.",
            ),
            t(
              "messengerSetup.tips.ai",
              "Each Page has its own AI persona, store name and Q&A: Settings → AI Agent & Q&A → Line, or the Page's AI Instructions button.",
            ),
          ]}
        />
      </StepCard>
    </div>
  );

  const instagramSteps = (
    <div className="space-y-2.5">
      <StepCard
        number={1}
        title={t(
          "instagramSetup.prepare.title",
          "Get the Instagram account ready",
        )}
        defaultOpen={!pagesConnected}
      >
        <Instructions
          items={[
            <>
              {t(
                "instagramSetup.prepare.professional",
                "In the Instagram app, make it a professional account (Business or Creator):",
              )}{" "}
              <Path>
                Settings → Account type and tools → Switch to professional
                account
              </Path>
            </>,
            <>
              {t(
                "instagramSetup.prepare.link",
                "Link it to your Facebook Page:",
              )}{" "}
              <Path>Edit profile → Page</Path>.{" "}
              {t(
                "instagramSetup.prepare.linkWhy",
                "Instagram messages reach this inbox through that Page; an account without a Page does not appear when you connect.",
              )}
            </>,
            <>
              {t(
                "instagramSetup.prepare.access",
                "Allow apps to read its messages:",
              )}{" "}
              <Path>
                Settings → Messages and story replies → Message controls →
                Connected tools → Allow access to messages
              </Path>
            </>,
            t(
              "instagramSetup.prepare.admin",
              "You need a Facebook account that manages that Page.",
            ),
          ]}
        />
      </StepCard>

      {configured && (
        <p className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-xs leading-5 text-brand-900 dark:border-brand-900/40 dark:bg-brand-950/30 dark:text-brand-200">
          {t(
            "instagramSetup.appReady",
            "This workspace's Meta app is already saved, and Instagram uses the same one as Messenger. If Messenger works, skip steps 2 to 5.",
          )}
        </p>
      )}
      {appSteps}

      <StepCard
        number={6}
        title={t(
          "instagramSetup.permissions.title",
          "Allow Instagram in the Meta app",
        )}
        defaultOpen={!pagesConnected}
      >
        <p>
          {t(
            "instagramSetup.permissions.intro",
            "The app needs these two permissions besides the Messenger ones:",
          )}{" "}
          <Path>instagram_basic</Path> {t("messengerSetup.and", "and")}{" "}
          <Path>instagram_manage_messages</Path>
        </p>
        <Instructions
          items={[
            <>
              {t(
                "instagramSetup.permissions.useCases",
                "If the app has Use cases in its left menu, open",
              )}{" "}
              <Path>
                Use cases → Engage with customers on Messenger from Meta →
                Customize
              </Path>{" "}
              {t("instagramSetup.permissions.add", "and add both.")}
            </>,
            <>
              {t(
                "instagramSetup.permissions.review",
                "Otherwise look for them under",
              )}{" "}
              <Path>App Review → Permissions and Features</Path>.
            </>,
            t(
              "instagramSetup.permissions.invalid",
              "If the Facebook login in the next step says “Invalid Scopes”, one of them is still missing here.",
            ),
          ]}
        />
      </StepCard>

      <StepCard
        number={7}
        title={t(
          "instagramSetup.connect.title",
          "Connect your Instagram account",
        )}
        done={pagesConnected}
        defaultOpen={openBeforePages}
      >
        <Instructions
          items={[
            t(
              "instagramSetup.connect.login",
              "Log in with the Facebook account that manages the Page, tick the Page and its Instagram account, and allow every permission. Keep Pages that are already connected ticked, or they lose access.",
            ),
            t(
              "instagramSetup.connect.pick",
              "Back here, choose the Instagram accounts to bring into the inbox.",
            ),
          ]}
        />
        {configured && data.pagesUnavailableReason && (
          <p className="text-amber-800 dark:text-amber-200">
            {data.pagesUnavailableReason}
          </p>
        )}
        <Button
          type="button"
          onClick={() => login.mutate()}
          disabled={
            !configured ||
            login.isPending ||
            Boolean(configured && data.pagesUnavailableReason)
          }
          className="bg-[#C13584] text-white hover:bg-[#a82c72]"
        >
          {login.isPending ? (
            <Loader2 className="mr-1.5 size-4 animate-spin" />
          ) : (
            <ExternalLink className="mr-1.5 size-4" />
          )}
          {t("instagramSetup.connect.button", "Connect Instagram")}
        </Button>
      </StepCard>

      <StepCard
        number={8}
        title={t(
          "instagramSetup.webhook.title",
          "Webhook (set up automatically)",
        )}
      >
        <p>
          {t(
            "instagramSetup.webhook.intro",
            "Converra sets this in the Meta app when you connect. Only if it says that failed, open Webhooks in the Meta app, choose Instagram in the list, click Subscribe to this object, and paste these.",
          )}
        </p>
        {configured ? (
          <>
            <CopyField
              id="instagram-webhook-url"
              label={t("messengerApp.callbackUrl", "Callback URL")}
              value={data.webhookUrl}
            />
            <CopyField
              id="instagram-verify-token"
              label={t("messengerApp.verifyToken", "Verify token")}
              value={data.verifyToken}
              secret
            />
            {copy(
              "instagram-webhook-fields",
              t("messengerSetup.webhook.fieldsLabel", "Webhook fields"),
              setup?.instagramWebhookFields?.join(", "),
            )}
          </>
        ) : (
          <p className="text-amber-800 dark:text-amber-200">
            {t(
              "messengerSetup.webhook.saveFirst",
              "Save the App ID and App Secret (step 4) first; the Callback URL and Verify token appear here then.",
            )}
          </p>
        )}
      </StepCard>

      <StepCard
        number={9}
        title={t(
          "instagramSetup.live.title",
          "Test, then open it to every customer",
        )}
        defaultOpen={configured && pagesConnected}
      >
        <Instructions
          items={[
            <>
              {t(
                "instagramSetup.live.publish",
                "Switch the app to Live. Meta sends Instagram messages only from a published app:",
              )}{" "}
              <Path>App Mode: Development → Live</Path>
            </>,
            <>
              {t(
                "instagramSetup.live.tester",
                "Until Meta approves the app, only people with a role on it get through. To test, add the person under",
              )}{" "}
              <Path>App roles → Roles → Tester</Path>{" "}
              {t(
                "instagramSetup.live.testerSend",
                "and have them message the account from their own Instagram.",
              )}
            </>,
            <>
              {t(
                "instagramSetup.live.review",
                "For every customer, request Advanced Access to these in",
              )}{" "}
              <Path>App Review → Permissions and Features</Path>:{" "}
              <Path>instagram_manage_messages</Path>,{" "}
              <Path>instagram_basic</Path>, <Path>pages_manage_metadata</Path>.{" "}
              {t(
                "instagramSetup.live.verification",
                "Meta also asks for Business Verification.",
              )}
            </>,
          ]}
        />
      </StepCard>

      <StepCard
        number={10}
        title={t("messengerSetup.tips.title", "Good to know")}
      >
        <Instructions
          items={[
            t(
              "instagramSetup.tips.window",
              "Instagram allows replies only within 24 hours of the customer's last message. After that, the customer has to write again.",
            ),
            t(
              "instagramSetup.tips.files",
              "Instagram takes PNG, JPG or GIF images up to 8 MB, MP4 videos, M4A or WAV audio and PDF files up to 25 MB. A long text is sent as several messages.",
            ),
            t(
              "instagramSetup.tips.phone",
              "A reply typed in the Instagram app shows here too, and pauses the AI for that customer.",
            ),
            t(
              "instagramSetup.tips.ai",
              "Each account has its own AI persona, store name and Q&A: Settings → AI Agent & Q&A → Line, or the account's AI Instructions button.",
            ),
          ]}
        />
      </StepCard>
    </div>
  );

  const isInstagram = channel === "instagram";
  const setupSteps = isInstagram ? instagramSteps : messengerSteps;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="mx-4 w-[calc(100vw-2rem)] max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl p-0 sm:w-full">
        <div className="border-b border-[#d5eae5] bg-[#f8faf8] p-5 dark:border-dark-border dark:bg-white/[0.025] sm:p-6">
          <DialogHeader className="text-left">
            <div
              className={cn(
                "mb-2 grid h-11 w-11 place-items-center rounded-xl text-white",
                isInstagram
                  ? "bg-gradient-to-br from-[#F58529] via-[#DD2A7B] to-[#8134AF]"
                  : "bg-[#0084FF]",
              )}
            >
              {isInstagram ? (
                <InstagramMark className="h-6 w-6" />
              ) : (
                <MessengerMark className="h-6 w-6" />
              )}
            </div>
            <DialogTitle className="text-xl">
              {isInstagram
                ? t("instagramSetup.dialogTitle", "Connect Instagram")
                : t("messengerApp.dialogTitle", "Connect Messenger")}
            </DialogTitle>
            <DialogDescription className="leading-6">
              {isInstagram
                ? t(
                    "instagramSetup.dialogDescription",
                    "Bring your Instagram direct messages into this inbox. Follow the steps from top to bottom.",
                  )
                : configured
                  ? t(
                      "messengerApp.dialogReady",
                      "Your Meta app is ready. Log in with Facebook and pick the Pages whose messages should come here.",
                    )
                  : t(
                      "messengerApp.description",
                      "Enter your Meta app's ID and secret to connect Facebook Pages. The secret is stored encrypted and is never shown again.",
                    )}
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="space-y-5 p-5 sm:p-6">
          {isLoading ? (
            <div className="flex items-center gap-2 text-xs text-[#637571]">
              <Loader2 className="size-4 animate-spin" />
              {t("messengerApp.loading", "Loading…")}
            </div>
          ) : forbiddenForRole ? (
            <p className="text-sm text-[#637571]">
              {t(
                "messengerApp.adminsOnly",
                "Only workspace owners and admins can connect Messenger and Instagram.",
              )}
            </p>
          ) : (
            <>
              {!canStore && (
                <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  {t(
                    "messengerApp.noKeyring",
                    "This server has no encryption key for channel credentials, so the app secret cannot be stored safely yet. Ask the server administrator to configure it.",
                  )}
                </div>
              )}

              {setupSteps}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
