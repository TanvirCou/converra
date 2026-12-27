import type { SalesOrderStatus } from "@converra/database";

/**
 * Courier status text to an order status, or null when it says nothing.
 *
 * "partial" is tested before "deliver" because Steadfast sends
 * `partial_delivered`, which is not a completed order.
 */
export function mapCourierStatus(raw: string): SalesOrderStatus | null {
  const status = raw.toLowerCase();
  if (status.includes("partial")) return "PARTIAL";
  if (status.includes("cancel") || status.includes("return")) {
    return "CANCELLED";
  }
  if (status.includes("undeliver")) return "PENDING";
  if (status.includes("deliver")) return "COMPLETED";
  if (/pending|review|hold|picked|transit/.test(status)) return "PENDING";
  return null;
}

/** Status text of an imported sheet. Unknown text means not finished yet. */
export function mapImportStatus(raw: string): SalesOrderStatus {
  const status = raw.toLowerCase().trim();
  if (
    /approve|complete/.test(status) &&
    !/cancel|reject|return|partial|pending/.test(status)
  ) {
    return "COMPLETED";
  }
  if (status === "paid") return "COMPLETED";
  if (status.includes("reject")) return "CANCELLED";
  return mapCourierStatus(status) ?? "PENDING";
}
