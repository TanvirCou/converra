import { BUSINESS_TYPES, type BusinessType } from "@converra/shared";

export type Say = (text: string) => string;

const asWritten: Say = (text) => text;

/** "2 client businesses" becomes "2 customers", in the same case and number. */
const asCustomers: Say = (text) =>
  text.replace(
    /\b(?:client )?(?:business(es|\(es\))?|client(s)?)(?!\w)/gi,
    (found, business?: string, client?: string) => {
      const word = /^[A-Z]/.test(found) ? "Customer" : "customer";
      if (business?.startsWith("(")) return `${word}(s)`;
      return business || client ? `${word}s` : word;
    },
  );

/**
 * The screens are written for selling to businesses. A shop or a restaurant
 * sells to people, so there the same words say "customer".
 */
export const customerWords = (type: BusinessType | null | undefined): Say =>
  BUSINESS_TYPES[type ?? "general"].sellsToPeople ? asCustomers : asWritten;
