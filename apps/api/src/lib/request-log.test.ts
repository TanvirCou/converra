import { expect, test } from "bun:test";
import { redactRequestLine } from "./request-log.js";

test.each([
  ["<-- GET /api/contacts?q=0171", "<-- GET /api/contacts"],
  [
    "--> POST /api/sales-webhooks/steadfast/k3y 200 5ms",
    "--> POST /api/sales-webhooks/steadfast/*** 200 5ms",
  ],
  [
    "<-- POST /api/channel-ingress/telegram_bot/k3y",
    "<-- POST /api/channel-ingress/telegram_bot/***",
  ],
  ["<-- GET /api/invitations/t0ken", "<-- GET /api/invitations/***"],
  [
    "<-- GET /api/sales/actions/getOrders",
    "<-- GET /api/sales/actions/getOrders",
  ],
])("%s", (line, logged) => {
  expect(redactRequestLine(line)).toBe(logged);
});
