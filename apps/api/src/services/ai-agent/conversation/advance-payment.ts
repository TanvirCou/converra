import type { SupportedLanguage } from "../gemini/prompts.js";

/**
 * How a customer pays the courier advance. Without a saved number the reply
 * says the team will send one: a made-up number would send money to a stranger.
 */
export function advancePaymentInstruction(
  amount: number,
  bkashNumber: string | null | undefined,
  language: SupportedLanguage,
): string {
  if (language === "bangla") {
    return bkashNumber
      ? `কুরিয়ার চার্জ ৳${amount} টাকা অগ্রিম আমাদের বিকাশ নম্বরে (${bkashNumber}) পাঠিয়ে TrxID টি এখানে জানান।`
      : `কুরিয়ার চার্জ ৳${amount} টাকা অগ্রিম দিতে হবে। আমাদের টিম আপনাকে পেমেন্ট নম্বর জানিয়ে দেবে, তার আগে কোথাও টাকা পাঠাবেন না।`;
  }
  if (language === "english") {
    return bkashNumber
      ? `Please send the ৳${amount} courier advance to our bKash number (${bkashNumber}) and reply with your TrxID.`
      : `A ৳${amount} courier advance is needed. Our team will send you the payment number. Please do not send money before that.`;
  }
  return bkashNumber
    ? `Courier charge ৳${amount} taka advance amader bKash number e (${bkashNumber}) pathiye TrxID ta ekhane janaben please.`
    : `Courier charge ৳${amount} taka advance lagbe. Amader team apnake payment number janiye dibe, tar age kothao taka pathaben na please.`;
}
