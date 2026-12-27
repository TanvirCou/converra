import { ChevronDown } from "lucide-react";
import type { SiteInfo } from "../lib/api/site";

export interface Question {
  q: string;
  a: string;
}

/** Answers follow the installation's own settings where they mention numbers. */
export function getFaq(site: SiteInfo | undefined): {
  title: string;
  items: Question[];
}[] {
  const trial = site?.trialDays ?? 14;
  const grace = site?.graceDays ?? 3;
  return [
    {
      title: "Getting started",
      items: [
        {
          q: "Do I need a card for the free trial?",
          a: `No. Create an account, confirm your email and name your workspace. Every feature is open for ${trial} days.`,
        },
        {
          q: "Can I keep my existing WhatsApp number?",
          a: "Yes. You connect the number you already use by scanning a QR code, the same way as WhatsApp Web. Your phone keeps working as before.",
        },
        {
          q: "Can I bring my customer list with me?",
          a: "Yes. Import businesses and past orders from an Excel or CSV file. You check every row before it is saved.",
        },
      ],
    },
    {
      title: "Plans and payment",
      items: [
        {
          q: "How can I pay?",
          a: site?.onlinePayments
            ? "Pay online with a mobile wallet such as bKash or Rocket, a card or internet banking. The payment page is run by PayStation, and we never see your card or wallet details."
            : "Send the payment by mobile wallet or bank, then enter the transaction ID on the Plan & billing page. Your plan starts when we have checked it.",
        },
        {
          q: "Does one plan cover all my workspaces?",
          a: `No. The price is for one workspace, because each has its own team, WhatsApp numbers and data. Your account gets one free trial of ${trial} days, for the first workspace you open. A further workspace is read-only until you choose a plan for it.`,
        },
        {
          q: "What happens when my period ends?",
          a: `Everything keeps working for ${grace} more days. After that the workspace is read-only: you can see all your data, and you can add to it again as soon as you renew.`,
        },
        {
          q: "Can I change plan in the middle of a month?",
          a: "Yes. The value of the paid days you have left is moved to the new plan as extra time, so an upgrade never costs you twice.",
        },
        {
          q: "Will you charge me automatically?",
          a: "No. Each payment is one you start yourself. Nothing is taken from your account on its own.",
        },
      ],
    },
    {
      title: "Team and data",
      items: [
        {
          q: "Can I limit what each person sees?",
          a: "Yes. Every member has a role, and owners can switch single permissions on or off, such as exporting data or sending broadcasts.",
        },
        {
          q: "Can another company see my data?",
          a: "No. Each workspace is stored in its own separate part of the database, and every request is checked against your membership.",
        },
        {
          q: "Can I take my data out?",
          a: "Yes. Contacts and conversations can be exported by people you give that permission to.",
        },
      ],
    },
  ];
}

export function FaqList({ items }: { items: Question[] }) {
  return (
    <div className="glass-card divide-y divide-brand-700/10 rounded-3xl border dark:divide-white/10">
      {items.map((item) => (
        <details key={item.q} className="group px-5 sm:px-7">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-lg font-semibold focus-visible:outline-none focus-visible:underline [&::-webkit-details-marker]:hidden">
            {item.q}
            <ChevronDown
              className="h-5 w-5 shrink-0 transition-transform duration-300 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <p className="max-w-3xl pb-6 text-slate-600 dark:text-dark-text-secondary">
            {item.a}
          </p>
        </details>
      ))}
    </div>
  );
}
