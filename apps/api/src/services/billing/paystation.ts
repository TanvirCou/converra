import type { GatewayMode } from "@converra/database";
import { ServiceUnavailableError } from "../../lib/errors.js";
import { createLogger, formatError } from "../../lib/logger.js";

/** PayStation hosted checkout: https://paystation.com.bd/documentation */
const logger = createLogger("PayStation");
const BASE_URL: Record<GatewayMode, string> = {
  sandbox: "https://sandbox.paystation.com.bd",
  live: "https://api.paystation.com.bd",
};
const TIMEOUT_MS = 20_000;

/** The shared test account PayStation publishes in its documentation. */
export const SANDBOX_ACCOUNT = {
  merchantId: "104-1653730183",
  password: "gamecoderstorepass",
};

export interface GatewayTransaction {
  status: "processing" | "success" | "failed" | "refund";
  trxId: string;
  amount: number;
  method: string;
}

async function post(
  url: string,
  form: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", ...headers },
      body: new URLSearchParams(form),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") throw new Error("Unexpected reply");
    return body as Record<string, unknown>;
  } catch (err) {
    logger.error({ url, err: formatError(err) }, "PayStation request failed");
    throw new ServiceUnavailableError(
      "The payment service did not answer. Please try again in a minute.",
    );
  }
}

/** Only ever send a customer to PayStation itself. */
export function isGatewayUrl(value: unknown): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return (
    protocol === "https:" &&
    (hostname === "paystation.com.bd" ||
      hostname.endsWith(".paystation.com.bd"))
  );
}

/** Open a checkout and return the page where the customer pays. */
export async function createGatewayPayment(
  mode: GatewayMode,
  account: { merchantId: string; password: string },
  payment: {
    invoice: string;
    amountBdt: number;
    customerPaysCharge: boolean;
    item: string;
    customer: { name: string; phone: string; email: string };
    callbackUrl: string;
  },
): Promise<string> {
  const body = await post(`${BASE_URL[mode]}/initiate-payment`, {
    merchantId: account.merchantId,
    password: account.password,
    invoice_number: payment.invoice,
    currency: "BDT",
    payment_amount: String(payment.amountBdt),
    pay_with_charge: payment.customerPaysCharge ? "1" : "0",
    reference: payment.item,
    cust_name: payment.customer.name,
    cust_phone: payment.customer.phone,
    cust_email: payment.customer.email,
    callback_url: payment.callbackUrl,
    checkout_items: payment.item,
  });
  if (String(body.status_code) !== "200" || !isGatewayUrl(body.payment_url)) {
    logger.error(
      { mode, code: body.status_code, message: body.message },
      "PayStation refused to open a checkout",
    );
    throw new ServiceUnavailableError(
      "The payment service could not start this payment. Please try again, or pay another way.",
    );
  }
  return body.payment_url;
}

/**
 * Ask PayStation what happened to an invoice. Its redirects and notifications
 * are not signed, so this answer is the only proof of payment. Null means
 * PayStation has no transaction for the invoice yet.
 */
export async function readGatewayTransaction(
  mode: GatewayMode,
  merchantId: string,
  invoice: string,
): Promise<GatewayTransaction | null> {
  const body = await post(
    `${BASE_URL[mode]}/transaction-status`,
    { invoice_number: invoice },
    { merchantId },
  );
  const data = body.data as Record<string, unknown> | undefined;
  if (String(body.status_code) !== "200" || !data) return null;
  if (String(data.invoice_number) !== invoice) return null;
  const status = String(data.trx_status ?? "").toLowerCase();
  if (!["processing", "success", "failed", "refund"].includes(status)) {
    return null;
  }
  return {
    status: status as GatewayTransaction["status"],
    trxId: String(data.trx_id ?? "").trim(),
    amount: Number(data.payment_amount),
    method: String(data.payment_method ?? "").trim(),
  };
}
