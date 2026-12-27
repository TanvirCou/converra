import type { ReactNode } from "react";
import { Link } from "react-router";
import { type SiteInfo, useSiteInfo } from "../../lib/api/site";
import { container, muted, usePageMeta } from "../SiteLayout";

const UPDATED = "24 December 2026";
type Section = [title: string, body: ReactNode];

const list = (items: ReactNode[]) => (
  <ul className="list-disc space-y-1.5 pl-5">
    {items.map((item, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: fixed text
      <li key={index}>{item}</li>
    ))}
  </ul>
);
const contact = (
  <Link to="/contact" className="font-semibold underline underline-offset-4">
    contact us
  </Link>
);

/** Starting texts. The operator should have them checked before going live. */
const DOCUMENTS: Record<
  "privacy" | "terms" | "refunds",
  { title: string; intro: string; sections: (site?: SiteInfo) => Section[] }
> = {
  privacy: {
    title: "Privacy policy",
    intro:
      "What information Converra handles, why, and the choices you have about it.",
    sections: () => [
      [
        "Information we handle",
        list([
          "If you use Converra for your work: your name, email address, sign-in details and what you do in the workspace.",
          "If you message a business that uses Converra: your messages, files, name, phone number or account ID, and the time of each message.",
          "What a business saves about its customers: addresses, map locations, orders and delivery status.",
          "If you write to us: what you put in the contact form.",
        ]),
      ],
      [
        "How we use it",
        list([
          "To show each workspace its own conversations, customers and orders.",
          "To deliver replies and notifications.",
          "To suggest or send automatic replies, where a business has turned them on. The text needed for the reply goes to an AI service.",
          "To take payment, keep the service secure and prevent abuse.",
        ]),
      ],
      [
        "Payments",
        "Online payments are handled by PayStation. We send them your name, email, phone number and the amount. We receive the result, the payment method and a transaction ID. We never receive your card number, PIN or one-time code.",
      ],
      [
        "Who receives it",
        list([
          "The business you messaged and the members of its workspace.",
          "WhatsApp, Telegram and Meta, to carry messages.",
          "Services a workspace connects itself, such as Steadfast, Google Maps or Geoapify.",
          "Companies that host the service or send its email.",
          "Authorities, when the law requires it.",
        ]),
      ],
      [
        "Advertising",
        "We do not sell personal information, and we do not use it for advertising.",
      ],
      [
        "How long we keep it",
        "Workspace data is kept while the workspace exists. It is removed when the workspace is closed or when a valid deletion request is made. Payment records are kept as long as accounting law requires.",
      ],
      [
        "Your choices",
        <>
          You can ask for a copy of your information, a correction, or its
          deletion. To do this, {contact}. If you messaged a business that uses
          Converra, see also the{" "}
          <a
            href={`${import.meta.env.VITE_API_URL || "http://localhost:5445/api"}/legal/data-deletion`}
            className="font-semibold underline underline-offset-4"
          >
            deletion instructions
          </a>
          .
        </>,
      ],
    ],
  },
  terms: {
    title: "Terms of service",
    intro: "The agreement between you and us when you use Converra.",
    sections: (site) => [
      [
        "Your account",
        "Give correct information when you register, and keep your password to yourself. You are responsible for what happens in your account and for the people you invite to your workspace.",
      ],
      [
        "Using the service fairly",
        list([
          "Message only people who expect to hear from your business.",
          "Follow the rules of WhatsApp, Telegram, Meta and any other service you connect.",
          "Do not send spam, unlawful content or malware, and do not try to reach another workspace's data.",
          "We may suspend an account or workspace that breaks these rules.",
        ]),
      ],
      [
        "Trial, plans and payment",
        `Each account gets one free trial of ${site?.trialDays ?? 14} days, for the first workspace it opens. Every workspace needs its own plan, and a further workspace is read-only until its first payment. You pay in advance for a month or a year. Payments do not repeat on their own. If a period ends without renewal, the workspace keeps working for ${site?.graceDays ?? 3} days and then becomes read-only until you renew.`,
      ],
      [
        "Price changes",
        "We may change prices. A new price applies from your next payment, never to a period you have already paid for.",
      ],
      [
        "Your data",
        "Your data belongs to you. You allow us to store and process it only to provide the service. You can export it while your workspace is open.",
      ],
      [
        "Services we do not control",
        "WhatsApp, Telegram, Meta, couriers, maps and payment companies can change or interrupt their services. We are not responsible for those interruptions, or if one of them restricts your account.",
      ],
      [
        "Availability and responsibility",
        "We work to keep Converra available, but we cannot promise that it never stops or never contains errors. As far as the law allows, our total responsibility is limited to what you paid us in the last three months.",
      ],
      [
        "Ending the agreement",
        "You can stop at any time and close your workspace. We may end the service with notice, and will give you time to export your data unless the law or a serious breach prevents it.",
      ],
      ["Law", "These terms follow the laws of Bangladesh."],
    ],
  },
  refunds: {
    title: "Refund policy",
    intro: "When we return a payment, and how to ask for it.",
    sections: () => [
      [
        "When we refund",
        list([
          "You were charged twice for the same period.",
          "You paid, but the plan never started and we could not start it for you.",
          "You were charged a different amount from the one shown at checkout.",
        ]),
      ],
      [
        "When we do not",
        "A period that has already started is not refunded because it was not used. The free trial lets you try every feature before you pay.",
      ],
      [
        "Changing plan",
        "You do not need a refund to change plan. The value of your remaining paid days moves to the new plan as extra time.",
      ],
      [
        "How to ask",
        <>
          Within 7 days of the payment, {contact} with your workspace name and
          the invoice or transaction ID. Never send a PIN, password or card
          number.
        </>,
      ],
      [
        "How you get the money",
        "An approved refund goes back to the wallet, card or account you paid from. We send it within 10 working days; your bank or wallet may need longer to show it.",
      ],
    ],
  },
};

export function LegalPage({ kind }: { kind: keyof typeof DOCUMENTS }) {
  const { data: site } = useSiteInfo();
  const document = DOCUMENTS[kind];
  usePageMeta(`${document.title} | Converra`, document.intro);
  return (
    <article className={`${container} max-w-3xl pt-16 sm:pt-24`}>
      <h1 className="text-4xl font-semibold sm:text-6xl">{document.title}</h1>
      <p className={`mt-5 text-xl ${muted}`}>{document.intro}</p>
      <p className={`mt-3 ${muted}`}>Last updated {UPDATED}</p>
      <div className="mt-12 space-y-10">
        {document.sections(site).map(([title, body]) => (
          <section key={title}>
            <h2 className="text-2xl font-semibold">{title}</h2>
            <div className="mt-3">
              {typeof body === "string" ? <p>{body}</p> : body}
            </div>
          </section>
        ))}
      </div>
    </article>
  );
}
