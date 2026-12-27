import { db } from "@converra/database";
import { sendEmail } from "../../lib/email.js";
import {
  type BrandedEmailContent,
  emailHeaderText,
  renderBrandedEmail,
  renderPlainTextEmail,
} from "../../lib/email-template.js";
import { NotFoundError } from "../../lib/errors.js";
import { getPublicSite } from "./settings.service.js";

export const CONTACT_TOPICS = [
  "sales",
  "support",
  "billing",
  "partnership",
  "other",
] as const;

export interface ContactInput {
  name: string;
  email: string;
  phone?: string;
  company?: string;
  topic: (typeof CONTACT_TOPICS)[number];
  message: string;
}

/** Keep the message for the console, and email support when an address is set. */
export async function submitContactMessage(input: ContactInput): Promise<void> {
  await db
    .insertInto("contact_messages")
    .values({
      ...input,
      phone: input.phone || null,
      company: input.company || null,
    })
    .execute();
  const { supportEmail } = await getPublicSite();
  if (!supportEmail) return;
  const content: BrandedEmailContent = {
    preheader: `New ${input.topic} message from the website`,
    eyebrow: "Contact form",
    title: "New message from the website",
    paragraphs: ["Reply to the address below."],
    details: [
      { label: "Name", value: input.name },
      { label: "Email", value: input.email },
      { label: "Phone", value: input.phone || "Not given" },
      { label: "Company", value: input.company || "Not given" },
    ],
    callout: { label: "Message", text: input.message },
  };
  // The message is already saved, so a mail problem is not the visitor's.
  await sendEmail({
    to: supportEmail,
    subject: `Contact: ${input.topic} from ${emailHeaderText(input.name, "a visitor")}`,
    html: renderBrandedEmail(content),
    text: renderPlainTextEmail(content),
  }).catch(() => undefined);
}

export async function listContactMessages(params: {
  handled: boolean;
  page: number;
  limit: number;
}) {
  const query = db
    .selectFrom("contact_messages")
    .where("handled_at", params.handled ? "is not" : "is", null);
  const [{ count }, rows] = await Promise.all([
    query
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow(),
    query
      .selectAll()
      .orderBy("created_at", "desc")
      .orderBy("id")
      .limit(params.limit)
      .offset((params.page - 1) * params.limit)
      .execute(),
  ]);
  return {
    total: Number(count),
    messages: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      company: row.company,
      topic: row.topic,
      message: row.message,
      handledAt: row.handled_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
    })),
  };
}

export async function setContactMessageHandled(
  id: string,
  handled: boolean,
): Promise<void> {
  const result = await db
    .updateTable("contact_messages")
    .set({ handled_at: handled ? new Date() : null })
    .where("id", "=", id)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) throw new NotFoundError("Message");
}
