import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, LoaderCircle, Mail, MapPin, Phone } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { ChoiceField } from "../../components/ui/choice-field";
import {
  CONTACT_TOPICS,
  type ContactTopic,
  siteApi,
  useSiteInfo,
} from "../../lib/api/site";
import {
  container,
  muted,
  PageIntro,
  primaryButton,
  usePageMeta,
} from "../SiteLayout";

const field =
  "glass-field mt-1.5 w-full rounded-xl px-4 text-base placeholder:text-slate-500 dark:placeholder:text-dark-text-tertiary";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the child
    <label className="block font-medium">
      {label}
      {children}
    </label>
  );
}

export function ContactPage() {
  usePageMeta(
    "Contact | Converra",
    "Ask about plans, support, payments or working together.",
  );
  const { data: site } = useSiteInfo();
  const [topic, setTopic] = useState<ContactTopic>("sales");
  const send = useMutation({ mutationFn: siteApi.contact });
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    send.mutate({
      name: text("name"),
      email: text("email"),
      phone: text("phone") || undefined,
      company: text("company") || undefined,
      website: text("website") || undefined,
      topic,
      message: text("message"),
    });
  };
  const whatsapp = site?.whatsapp.replace(/\D/g, "");

  return (
    <>
      <PageIntro title="Talk to a person">
        <p>
          Ask about plans, a payment, or whether Converra suits the way your
          team works.
        </p>
      </PageIntro>
      <div
        className={`${container} grid items-start gap-10 lg:grid-cols-[1.6fr_1fr] lg:gap-16`}
      >
        <div className="glass-card rounded-3xl border p-6 sm:p-9">
          {send.isSuccess ? (
            <div role="status" className="py-10 text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-brand-600 dark:text-brand-300" />
              <h2 className="mt-4 text-3xl font-semibold">Message sent</h2>
              <p className={`mt-2 ${muted}`}>
                We will answer at the email address you gave.
              </p>
              <button
                type="button"
                onClick={() => send.reset()}
                className="mt-6 font-semibold underline underline-offset-4"
              >
                Write another message
              </button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Your name">
                  <input
                    name="name"
                    required
                    minLength={2}
                    maxLength={100}
                    autoComplete="name"
                    className={`${field} h-12`}
                  />
                </Field>
                <Field label="Email">
                  <input
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    autoComplete="email"
                    className={`${field} h-12`}
                  />
                </Field>
                <Field label="Phone (optional)">
                  <input
                    name="phone"
                    type="tel"
                    maxLength={40}
                    autoComplete="tel"
                    className={`${field} h-12`}
                  />
                </Field>
                <Field label="Company (optional)">
                  <input
                    name="company"
                    maxLength={120}
                    autoComplete="organization"
                    className={`${field} h-12`}
                  />
                </Field>
              </div>
              <div className="[&_button]:h-12 [&_label]:text-base">
                <ChoiceField
                  label="What is it about?"
                  value={topic}
                  onChange={setTopic}
                  options={(Object.keys(CONTACT_TOPICS) as ContactTopic[]).map(
                    (value) => ({ value, label: CONTACT_TOPICS[value] }),
                  )}
                />
              </div>
              <Field label="Message">
                <textarea
                  name="message"
                  required
                  minLength={10}
                  maxLength={5000}
                  rows={6}
                  className={`${field} py-3`}
                />
              </Field>
              <div className="absolute -left-[9999px]" aria-hidden="true">
                <label>
                  Leave this empty
                  <input name="website" tabIndex={-1} autoComplete="off" />
                </label>
              </div>
              {send.error && (
                <p
                  role="alert"
                  className="rounded-xl bg-red-50 px-4 py-3 text-red-700 dark:bg-red-950/40 dark:text-red-300"
                >
                  {send.error.message}
                </p>
              )}
              <button
                type="submit"
                disabled={send.isPending}
                className={`${primaryButton} w-full disabled:opacity-60 sm:w-auto`}
              >
                {send.isPending && (
                  <LoaderCircle className="h-5 w-5 animate-spin" />
                )}
                Send message
              </button>
            </form>
          )}
        </div>
        <address className="space-y-6 not-italic">
          {site?.supportEmail && (
            <p className="flex gap-3">
              <Mail className="mt-1 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-300" />
              <a
                href={`mailto:${site.supportEmail}`}
                className="break-all text-lg font-semibold hover:underline"
              >
                {site.supportEmail}
              </a>
            </p>
          )}
          {site?.supportPhone && (
            <p className="flex gap-3">
              <Phone className="mt-1 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-300" />
              <a
                href={`tel:${site.supportPhone}`}
                className="text-lg font-semibold hover:underline"
              >
                {site.supportPhone}
              </a>
            </p>
          )}
          {whatsapp && (
            <p>
              <a
                href={`https://wa.me/${whatsapp}`}
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline underline-offset-4"
              >
                Chat with us on WhatsApp
              </a>
            </p>
          )}
          {site?.address && (
            <p className="flex gap-3">
              <MapPin className="mt-1 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-300" />
              <span className="whitespace-pre-line text-lg">
                {site.address}
              </span>
            </p>
          )}
          <p className={muted}>
            Already a customer? Mention your workspace name, so we can find it
            quickly. Never send a password or PIN.
          </p>
        </address>
      </div>
    </>
  );
}
