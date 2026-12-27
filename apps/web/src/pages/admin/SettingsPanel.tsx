import { useQuery } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { ChoiceField } from "../../components/ui/choice-field";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { type PlatformSettings, platformApi } from "../../lib/api/billing";
import { API_BASE_URL } from "../../lib/api/client";
import {
  Check,
  card,
  Failed,
  Loading,
  muted,
  usePlatformMutation,
} from "./shared";

const SITE_FIELDS: [
  keyof PlatformSettings["site"],
  string,
  { type?: string; max: number; hint?: string },
][] = [
  ["companyName", "Company name", { max: 80 }],
  ["supportEmail", "Support email", { type: "email", max: 254 }],
  ["supportPhone", "Support phone", { type: "tel", max: 40 }],
  [
    "whatsapp",
    "WhatsApp number",
    { type: "tel", max: 40, hint: "With country code, like 8801712345678" },
  ],
  ["facebookUrl", "Facebook page", { type: "url", max: 300 }],
  ["linkedinUrl", "LinkedIn page", { type: "url", max: 300 }],
  ["youtubeUrl", "YouTube channel", { type: "url", max: 300 }],
  [
    "announcement",
    "Announcement",
    { max: 160, hint: "One line above every website page. Empty hides it." },
  ],
];

export function SettingsPanel() {
  const { data, error } = useQuery({
    queryKey: ["platform", "settings"],
    queryFn: platformApi.settings,
    // A background reload would wipe what is being typed.
    refetchOnWindowFocus: false,
  });
  if (error) return <Failed message={error.message} />;
  if (!data) return <Loading />;
  return (
    <>
      <PaymentSettings saved={data.payments} />
      <BillingSettings saved={data.billing} />
      <SiteSettings saved={data.site} />
    </>
  );
}

/** Edit one section and save it as a whole. */
function useSection<K extends keyof PlatformSettings>(
  section: K,
  saved: PlatformSettings[K],
) {
  const [draft, setDraft] = useState(saved);
  useEffect(() => {
    setDraft(saved);
  }, [saved]);
  const save = usePlatformMutation(
    (value: unknown) => platformApi.saveSettings(section, value),
    "Settings saved.",
  );
  const set = (change: Partial<PlatformSettings[K]>) =>
    setDraft((current) => ({ ...current, ...change }));
  return { draft, set, save };
}

function Section({
  title,
  intro,
  pending,
  onSave,
  children,
}: {
  title: string;
  intro: string;
  pending: boolean;
  onSave: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className={`${card} space-y-5 text-sm sm:p-6`}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className={`mt-0.5 ${muted}`}>{intro}</p>
      </div>
      {children}
      <Button type="submit" disabled={pending}>
        Save {title.toLowerCase()}
      </Button>
    </form>
  );
}

function PaymentSettings({ saved }: { saved: PlatformSettings["payments"] }) {
  const { draft, set, save } = useSection("payments", saved);
  const [password, setPassword] = useState("");
  const live = draft.gateway === "live";
  return (
    <Section
      title="Payments"
      intro="How workspaces pay for their plan."
      pending={save.isPending}
      onSave={() => {
        const { hasPassword: _, ...payments } = draft;
        save.mutate(
          { ...payments, password: password || undefined },
          { onSuccess: () => setPassword("") },
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoiceField
          label="PayStation"
          value={draft.gateway}
          onChange={(gateway) => set({ gateway })}
          options={[
            { value: "off", label: "Off" },
            { value: "sandbox", label: "Sandbox (test payments)" },
            { value: "live", label: "Live (real money)" },
          ]}
        />
      </div>
      {draft.gateway === "sandbox" && (
        <p className="rounded-xl bg-marigold-300/35 px-4 py-3 dark:bg-marigold-400/15">
          Sandbox payments start a plan without real money. Use this for testing
          only, never while real customers can sign up.
        </p>
      )}
      {live && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="font-medium">
            Merchant ID
            <Input
              className="mt-1 h-10"
              required
              maxLength={60}
              autoComplete="off"
              value={draft.merchantId}
              onChange={(event) => set({ merchantId: event.target.value })}
            />
          </label>
          <label className="font-medium">
            Merchant password
            <Input
              type="password"
              className="mt-1 h-10"
              required={!saved.hasPassword}
              maxLength={200}
              autoComplete="new-password"
              placeholder={saved.hasPassword ? "Saved. Type to replace it" : ""}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <p className={`sm:col-span-2 ${muted}`}>
            Ask PayStation to set this IPN address for your merchant account:{" "}
            <code className="break-all font-semibold">
              {API_BASE_URL}/billing/paystation/ipn
            </code>
          </p>
        </div>
      )}
      {draft.gateway !== "off" && (
        <Check
          label="The customer pays PayStation's charge"
          hint="PayStation adds its charge on top of the plan price."
          checked={draft.customerPaysCharge}
          onChange={(customerPaysCharge) => set({ customerPaysCharge })}
        />
      )}
      <Check
        label="Accept payments made by hand"
        hint="Owners send money themselves and give you the transaction ID to check."
        checked={draft.manualPayments}
        onChange={(manualPayments) => set({ manualPayments })}
      />
      {draft.manualPayments && (
        <label className="block font-medium">
          Instructions for paying by hand
          <Textarea
            className="mt-1"
            rows={4}
            maxLength={2000}
            placeholder="bKash merchant number, bank account, what to write as reference"
            value={draft.instructions}
            onChange={(event) => set({ instructions: event.target.value })}
          />
        </label>
      )}
    </Section>
  );
}

function BillingSettings({ saved }: { saved: PlatformSettings["billing"] }) {
  const { draft, set, save } = useSection("billing", saved);
  return (
    <Section
      title="Sign-ups"
      intro="Who can join, and how long they try it for free."
      pending={save.isPending}
      onSave={() => save.mutate(draft)}
    >
      <Check
        label="Anyone can create an account"
        hint="When this is off, only people with an invitation can join."
        checked={draft.signupsOpen}
        onChange={(signupsOpen) => set({ signupsOpen })}
      />
      <label className="block max-w-xs font-medium">
        Free trial in days
        <Input
          type="number"
          min={1}
          max={365}
          required
          className="mt-1 h-10"
          value={draft.trialDays}
          onChange={(event) => set({ trialDays: Number(event.target.value) })}
        />
        <span className={`mt-1 block font-normal ${muted}`}>
          Applies to new workspaces.
        </span>
      </label>
    </Section>
  );
}

function SiteSettings({ saved }: { saved: PlatformSettings["site"] }) {
  const { draft, set, save } = useSection("site", saved);
  return (
    <Section
      title="Website"
      intro="Contact details on the public pages. Empty ones are left out."
      pending={save.isPending}
      onSave={() => save.mutate(draft)}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {SITE_FIELDS.map(([key, label, { type = "text", max, hint }]) => (
          <label key={key} className="font-medium">
            {label}
            <Input
              type={type}
              maxLength={max}
              className="mt-1 h-10"
              value={draft[key]}
              onChange={(event) => set({ [key]: event.target.value })}
            />
            {hint && (
              <span className={`mt-1 block font-normal ${muted}`}>{hint}</span>
            )}
          </label>
        ))}
        <label className="font-medium sm:col-span-2">
          Address
          <Textarea
            className="mt-1"
            rows={2}
            maxLength={300}
            value={draft.address}
            onChange={(event) => set({ address: event.target.value })}
          />
        </label>
      </div>
    </Section>
  );
}
