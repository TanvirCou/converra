import type {
  CourierConfigDTO,
  GeospatialSyncStats,
  MapEngine,
  MapSettingsDTO,
  WebhookEventsResponseDTO,
} from "@converra/shared";
import { Copy, Loader2 } from "lucide-react";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { FeatureGate } from "@/components/billing/FeatureGate";
import { BkashNumberCard } from "@/components/settings/BkashNumberCard";
import { Button } from "@/components/ui/button";
import { ChoiceField } from "@/components/ui/choice-field";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/contexts/workspace-context";
import { useCustomerWords } from "@/sales/business-type";
import * as api from "../api";
import { useRouter } from "../compat/navigation";
import { AiOrdersSettings } from "./AiOrdersSettings";
import {
  BusinessTypeSettings,
  DeliveryFeesSettings,
} from "./BusinessTypeSettings";
import { InvoiceSettings } from "./InvoiceSettings";
import { OrderStepsSettings } from "./OrderStepsSettings";
import { PageHeader, useSales, WhenLoaded } from "./SalesLayout";

const card = "rounded-xl border glass-card p-5";
const muted = "text-slate-500 dark:text-slate-400";

export function SalesSettingsPage() {
  return (
    <div className="space-y-8">
      <PageHeader title="Sales settings">
        How this business takes orders, and its courier and map accounts. Secret
        keys are stored encrypted and never shown again.
      </PageHeader>
      <Section title="Business type">
        <BusinessTypeSettings />
      </Section>
      <Section title="Delivery charges">
        <DeliveryFeesSettings />
      </Section>
      <Section title="Orders taken by the AI">
        <AiOrdersSettings />
      </Section>
      <Section title="Order steps">
        <OrderStepsSettings />
      </Section>
      <Section title="Invoices and payment">
        <InvoiceSettings />
        <BkashNumberCard />
      </Section>
      <Section title="Steadfast courier">
        <FeatureGate feature="courier">
          <Courier />
        </FeatureGate>
      </Section>
      <Section title="Maps">
        <FeatureGate feature="maps">
          <Maps />
        </FeatureGate>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: ReactNode } & React.ComponentProps<typeof Input>) {
  return (
    <label className="block text-sm font-medium">
      {label}
      <Input className="mt-1 h-10" autoComplete="off" {...input} />
      {hint && (
        <span className={`mt-1 block text-xs font-normal ${muted}`}>
          {hint}
        </span>
      )}
    </label>
  );
}

function PasswordField(props: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field
      label="Your account password"
      hint="Confirms that it is you changing these keys."
      type="password"
      autoComplete="current-password"
      required
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}

/** Runs one change at a time, reports it, then reloads the page's data. */
function useRun() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async <T extends { success?: boolean; error?: string }>(
    name: string,
    task: () => Promise<T>,
    done: (result: T) => string,
  ): Promise<boolean> => {
    setBusy(name);
    try {
      const result = await task();
      if (result.error || result.success === false) {
        toast.error(result.error || "That did not work. Please try again.");
        return false;
      }
      toast.success(done(result));
      router.refresh();
      return true;
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

function Busy({ when }: { when: boolean }) {
  return when ? <Loader2 className="animate-spin" /> : null;
}

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB") : "never";

// ── Courier ─────────────────────────────────────────────────────────────────

function Courier() {
  const config = useSales<CourierConfigDTO>("getCourierConfig");
  return (
    <WhenLoaded queries={{ config }}>
      {(data) => (
        <div className="grid gap-4 lg:grid-cols-2">
          <CourierAccount config={data.config} />
          <CourierWebhook config={data.config} />
          <WebhookEvents />
        </div>
      )}
    </WhenLoaded>
  );
}

function CourierAccount({ config }: { config: CourierConfigDTO }) {
  const { can } = useWorkspace();
  const { busy, run } = useRun();
  const [apiKey, setApiKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [password, setPassword] = useState("");
  const [disconnecting, setDisconnecting] = useState(false);
  const balance = (result: { balance?: number }) =>
    `Steadfast answered. Balance: ৳${(result.balance ?? 0).toLocaleString("en-US")}.`;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(
      "save",
      () => api.saveSteadfastApiCredentials({ apiKey, secretKey, password }),
      () => "Courier account connected.",
    );
    if (saved) {
      setApiKey("");
      setSecretKey("");
      setPassword("");
    }
  };

  return (
    <div className={`${card} space-y-4`}>
      <h3 className="font-semibold">Merchant account</h3>
      {config.hasCredentials ? (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Fact label="API key" value={config.apiKeyHint ?? ""} />
          <Fact
            label="Balance"
            value={
              config.balance === null
                ? "Unknown"
                : `৳${config.balance.toLocaleString("en-US")}`
            }
          />
          <Fact label="Last checked" value={time(config.lastTestedAt)} />
          <Fact label="Last sync" value={time(config.lastSyncedAt)} />
        </dl>
      ) : (
        <p className={`text-sm ${muted}`}>
          Not connected. Copy both keys from your Steadfast merchant portal.
        </p>
      )}
      {config.hasCredentials && (
        <div className="flex flex-wrap gap-2">
          {can("can_deliver_orders") && (
            <Button
              disabled={busy !== null}
              onClick={() =>
                run("sync", api.syncSteadfastOrders, (result) =>
                  [
                    `Checked ${result.checkedCount ?? 0} orders, updated ${result.updatedCount ?? 0}.`,
                    result.unknownCount &&
                      `Steadfast has no status for ${result.unknownCount}.`,
                    result.failedCount &&
                      `It did not answer for ${result.failedCount}; try those again later.`,
                  ]
                    .filter(Boolean)
                    .join(" "),
                )
              }
            >
              <Busy when={busy === "sync"} /> Sync orders now
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() =>
              run("test", () => api.testSteadfastConnection(), balance)
            }
          >
            <Busy when={busy === "test"} /> Test connection
          </Button>
          <Button
            variant="ghost"
            disabled={busy !== null}
            onClick={() => setDisconnecting(true)}
          >
            Disconnect
          </Button>
        </div>
      )}
      <form
        onSubmit={save}
        className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800"
      >
        <Field
          label={config.hasCredentials ? "New API key" : "API key"}
          required
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <Field
          label={config.hasCredentials ? "New secret key" : "Secret key"}
          type="password"
          autoComplete="new-password"
          required
          value={secretKey}
          onChange={(event) => setSecretKey(event.target.value)}
        />
        <PasswordField value={password} onChange={setPassword} />
        <Button type="submit" variant="outline" disabled={busy !== null}>
          <Busy when={busy === "save"} />
          {config.hasCredentials ? "Replace keys" : "Connect Steadfast"}
        </Button>
      </form>
      <ConfirmationDialog
        open={disconnecting}
        onOpenChange={setDisconnecting}
        title="Disconnect Steadfast?"
        description="The stored keys and webhook address are removed and order statuses stop updating. Orders already here stay."
        confirmText="Disconnect"
        isDestructive
        isLoading={busy === "disconnect"}
        onConfirm={async () => {
          await run(
            "disconnect",
            api.disconnectSteadfastCourier,
            () => "Courier disconnected.",
          );
          setDisconnecting(false);
        }}
      />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className={`text-xs ${muted}`}>{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function CourierWebhook({ config }: { config: CourierConfigDTO }) {
  const { busy, run } = useRun();
  const [webhookSecret, setWebhookSecret] = useState("");
  const [password, setPassword] = useState("");
  const [rotating, setRotating] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(
      "secret",
      () => api.saveWebhookSettings({ webhookSecret, password }),
      () => "Auth token saved. Enter the same one in Steadfast.",
    );
    if (saved) {
      setWebhookSecret("");
      setPassword("");
    }
  };

  return (
    <div className={`${card} space-y-4`}>
      <h3 className="font-semibold">Live status updates</h3>
      <p className={`text-sm ${muted}`}>
        Paste this callback URL into Steadfast's webhook settings. It belongs to
        this workspace only, so keep it private.
      </p>
      {config.webhookUrl && (
        <div className="flex gap-2">
          <Input
            readOnly
            aria-label="Callback URL"
            className="h-10 font-mono text-xs"
            value={config.webhookUrl}
            onFocus={(event) => event.target.select()}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-10 w-10 shrink-0"
            aria-label="Copy callback URL"
            onClick={() =>
              navigator.clipboard.writeText(config.webhookUrl ?? "").then(
                () => toast.success("Copied."),
                () => toast.error("Select the address and copy it."),
              )
            }
          >
            <Copy />
          </Button>
        </div>
      )}
      <Button
        variant="outline"
        disabled={busy !== null}
        onClick={() =>
          config.webhookUrl
            ? setRotating(true)
            : void run("rotate", api.rotateWebhookUrl, () => "URL created.")
        }
      >
        <Busy when={busy === "rotate"} />
        {config.webhookUrl ? "Replace URL" : "Create callback URL"}
      </Button>
      <form
        onSubmit={save}
        className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800"
      >
        {!config.hasWebhookSecret && (
          <p
            role="status"
            className="text-sm text-amber-800 dark:text-amber-300"
          >
            Live updates are off until you save an auth token here and in
            Steadfast. The daily check still runs.
          </p>
        )}
        <Field
          label={`Auth token (${config.hasWebhookSecret ? "set" : "not set"})`}
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters. Enter the same token in Steadfast."
          minLength={12}
          required
          value={webhookSecret}
          onChange={(event) => setWebhookSecret(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            const token = crypto.randomUUID().replace(/-/g, "");
            navigator.clipboard.writeText(token).then(
              () => {
                setWebhookSecret(token);
                toast.success("New token filled in and copied.");
              },
              () => toast.error("Could not copy. Type a token of your own."),
            );
          }}
        >
          Make a token
        </Button>
        <PasswordField value={password} onChange={setPassword} />
        <Button type="submit" variant="outline" disabled={busy !== null}>
          <Busy when={busy === "secret"} /> Save token
        </Button>
      </form>
      <ConfirmationDialog
        open={rotating}
        onOpenChange={setRotating}
        title="Replace the callback URL?"
        description="The current URL stops working at once. Update it in Steadfast afterwards."
        confirmText="Replace URL"
        isLoading={busy === "rotate"}
        onConfirm={async () => {
          await run("rotate", api.rotateWebhookUrl, () => "URL replaced.");
          setRotating(false);
        }}
      />
    </div>
  );
}

function WebhookEvents() {
  const [page, setPage] = useState(1);
  const events = useSales<WebhookEventsResponseDTO>("getRecentWebhookEvents", [
    page,
    10,
  ]);
  return (
    <div className={`${card} lg:col-span-2`}>
      <h3 className="font-semibold">Webhook history</h3>
      <WhenLoaded queries={{ events }}>
        {({ events: data }) =>
          data.events.length === 0 ? (
            <p className={`mt-2 text-sm ${muted}`}>
              Nothing received from Steadfast yet.
            </p>
          ) : (
            <>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className={muted}>
                    <tr>
                      {["Received", "Invoice", "Courier status", "Result"].map(
                        (label) => (
                          <th key={label} className="py-2 pr-4 font-medium">
                            {label}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((event) => (
                      <tr
                        key={event.id}
                        className="border-t border-slate-100 align-top dark:border-slate-800"
                      >
                        <td className="whitespace-nowrap py-2 pr-4">
                          {time(event.createdAt)}
                        </td>
                        <td className="py-2 pr-4">{event.invoice ?? "None"}</td>
                        <td className="py-2 pr-4">{event.status ?? "None"}</td>
                        <td className="py-2">
                          <details>
                            <summary className="cursor-pointer">
                              {event.error ?? event.resultStatus}
                            </summary>
                            <pre className="mt-1 max-w-xl overflow-x-auto text-xs">
                              {event.payloadSnippet}
                            </pre>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.totalPages > 1 && (
                <div className="mt-3 flex items-center gap-3 text-sm">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </Button>
                  Page {data.page} of {data.totalPages}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page >= data.totalPages}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )
        }
      </WhenLoaded>
    </div>
  );
}

// ── Maps ────────────────────────────────────────────────────────────────────

function Maps() {
  const settings = useSales<MapSettingsDTO>("getMapSettings", [], {
    // A reload while typing would throw the typed keys away.
    refetchOnWindowFocus: false,
  });
  const stats = useSales<GeospatialSyncStats>("getGeospatialSyncStats");
  return (
    <WhenLoaded queries={{ settings, stats }}>
      {(data) => (
        <div className="grid gap-4 lg:grid-cols-2">
          <MapKeys settings={data.settings} />
          <PinSync stats={data.stats} />
        </div>
      )}
    </WhenLoaded>
  );
}

function MapKeys({ settings }: { settings: MapSettingsDTO }) {
  const { busy, run } = useRun();
  const [form, setForm] = useState({
    defaultEngine: settings.defaultEngine,
    googleBrowserKey: settings.googleBrowserKey,
    googleMapId: settings.googleMapId,
    geoapifyKey: settings.geoapifyKey,
  });
  const [googleServerKey, setGoogleServerKey] = useState("");
  const [removeServerKey, setRemoveServerKey] = useState(false);
  const [password, setPassword] = useState("");
  const bind = (key: "googleBrowserKey" | "googleMapId" | "geoapifyKey") => ({
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm({ ...form, [key]: event.target.value }),
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(
      "save",
      () =>
        api.saveMapSettings({
          ...form,
          ...(removeServerKey
            ? { googleServerKey: "" }
            : googleServerKey && { googleServerKey }),
          password,
        }),
      () => "Map settings saved.",
    );
    if (saved) {
      setGoogleServerKey("");
      setRemoveServerKey(false);
      setPassword("");
    }
  };
  const shared = "Empty uses the key shared by this installation.";

  return (
    <form onSubmit={save} className={`${card} space-y-3`}>
      <h3 className="font-semibold">Map keys</h3>
      <ChoiceField
        label="Map opened first"
        value={form.defaultEngine}
        onChange={(defaultEngine) => setForm({ ...form, defaultEngine })}
        options={[
          { value: "geoapify", label: "Open Street Map" },
          { value: "google", label: "Google Map" },
        ]}
      />
      <Field
        label="Open Street Map key (Geoapify)"
        hint={
          settings.usesPlatformGeoapifyKey
            ? shared
            : "Draws the Open Street Map and looks up addresses."
        }
        {...bind("geoapifyKey")}
      />
      <Field
        label="Google Map browser key"
        hint={
          settings.usesPlatformGoogleKey
            ? shared
            : "Browsers can read this key, so restrict it to your website in Google Cloud."
        }
        {...bind("googleBrowserKey")}
      />
      <Field label="Google map ID (optional)" {...bind("googleMapId")} />
      <Field
        label={`Google server key (${settings.hasGoogleServerKey ? "set" : "not set"})`}
        type="password"
        autoComplete="new-password"
        hint="For address lookup. Leave empty to keep the stored key."
        disabled={removeServerKey}
        value={googleServerKey}
        onChange={(event) => setGoogleServerKey(event.target.value)}
      />
      {settings.hasGoogleServerKey && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={removeServerKey}
            onChange={(event) => setRemoveServerKey(event.target.checked)}
          />
          Remove the stored server key
        </label>
      )}
      <PasswordField value={password} onChange={setPassword} />
      <Button type="submit" disabled={busy !== null}>
        <Busy when={busy === "save"} /> Save map settings
      </Button>
    </form>
  );
}

function PinSync({ stats }: { stats: GeospatialSyncStats }) {
  const say = useCustomerWords();
  const { busy, run } = useRun();
  const [progress, setProgress] = useState<string | null>(null);
  const stop = useRef(false);

  const test = (engine: MapEngine) =>
    run(
      engine,
      () => api.testMapProvider(engine),
      (result) => `${result.message} (${result.latencyMs} ms)`,
    );
  const sync = () =>
    run(
      "sync",
      async () => {
        stop.current = false;
        let cursor: string | null = null;
        let found = 0;
        let tried = 0;
        try {
          while (!stop.current) {
            const chunk: Awaited<
              ReturnType<typeof api.syncGoogleMapsPinsChunk>
            > = await api.syncGoogleMapsPinsChunk(10, cursor);
            if (chunk.error || !chunk.success) {
              return { success: false, error: chunk.error, found };
            }
            found += chunk.successCount ?? 0;
            tried += chunk.processedCount ?? 0;
            setProgress(`Tried ${tried}, found ${found}.`);
            cursor = chunk.cursor ?? null;
            if (chunk.completed || !cursor) break;
          }
          return { success: true, found };
        } finally {
          setProgress(null);
        }
      },
      (result) => `Added ${result.found} Google pins.`,
    );

  return (
    <div className={`${card} space-y-4`}>
      <h3 className="font-semibold">{say("Business locations")}</h3>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <Fact
          label={say("Active businesses")}
          value={String(stats.totalBusinesses)}
        />
        <Fact
          label="On Open Street Map"
          value={String(stats.osmLocatedCount)}
        />
        <Fact label="On Google Map" value={String(stats.googleLocatedCount)} />
        <Fact
          label="Missing a Google pin"
          value={String(stats.missingGoogleCount)}
        />
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={busy !== null || !stats.geoapifyKeyConfigured}
          onClick={() => test("geoapify")}
        >
          <Busy when={busy === "geoapify"} /> Test Open Street Map
        </Button>
        <Button
          variant="outline"
          disabled={busy !== null || !stats.googleKeyConfigured}
          onClick={() => test("google")}
        >
          <Busy when={busy === "google"} /> Test Google
        </Button>
      </div>
      <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
        <p className={`text-sm ${muted}`}>
          {say("Look up every business that has an address but no Google pin.")}{" "}
          Google charges your key for each lookup.
        </p>
        <div className="mt-3 flex items-center gap-3">
          <Button
            disabled={
              busy !== null ||
              !stats.googleKeyConfigured ||
              stats.missingGoogleCount === 0
            }
            onClick={sync}
          >
            <Busy when={busy === "sync"} /> Find missing pins
          </Button>
          {busy === "sync" && (
            <Button
              variant="ghost"
              onClick={() => {
                stop.current = true;
              }}
            >
              Stop
            </Button>
          )}
          <span className={`text-sm ${muted}`} aria-live="polite">
            {progress}
          </span>
        </div>
      </div>
    </div>
  );
}
