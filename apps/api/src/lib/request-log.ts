import { logger } from "hono/logger";

/** Routes whose last path part is a key or a token rather than an ID. */
const SECRET_PATHS =
  /(\/(?:channel-ingress\/[^/\s?]+|sales-webhooks\/[^/\s?]+|invitations|paystation\/return)\/)[^/\s?]+/g;

/** Drop the query and any key in the path: both can open something. */
export function redactRequestLine(line: string): string {
  return line.replace(/\?\S*/g, "").replace(SECRET_PATHS, "$1***");
}

export const requestLogger = logger((message, ...rest) =>
  console.log(redactRequestLine(message), ...rest),
);
