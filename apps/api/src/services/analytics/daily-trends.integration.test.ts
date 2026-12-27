import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { db } from "@converra/database";
import { sql } from "kysely";
import {
  clearTenantConnection,
  createTenantSchema,
  getSchemaName,
  getTenantConnection,
} from "../tenant.service.js";
import {
  getEngagementTrend,
  getMessageStats,
  getNewContactsTrend,
} from "./index.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

/**
 * Rows must land on their UTC day whatever timezone the server runs in. The
 * driver used to return a day as a local-midnight Date, so new contacts matched
 * no day at all and messages moved back a day east of Greenwich.
 */
describe("daily trends", () => {
  const companyId = crypto.randomUUID();
  const serverTimezone = process.env.TZ;
  const start = new Date("2026-03-01T00:00:00Z");
  const end = new Date("2026-03-04T23:59:59Z");

  beforeAll(async () => {
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await createTenantSchema(companyId);
    const tenantDb = getTenantConnection(companyId);
    const contact = async (createdAt: string) => {
      const id = crypto.randomUUID();
      await tenantDb
        .insertInto("contacts")
        .values({ id, push_name: "Shop", created_at: new Date(createdAt) })
        .execute();
      return id;
    };
    await contact("2026-02-20T12:00:00Z");
    // Either end of one UTC day; both fall on another day somewhere.
    const early = await contact("2026-03-02T00:30:00Z");
    await contact("2026-03-02T23:30:00Z");
    await contact("2026-03-04T12:00:00Z");
    for (const [fromMe, at] of [
      [false, "2026-03-02T00:30:00Z"],
      [true, "2026-03-02T23:30:00Z"],
      [false, "2026-03-04T12:00:00Z"],
    ] as const) {
      await tenantDb
        .insertInto("messages")
        .values({
          contact_id: early,
          from_me: fromMe,
          message_type: "text",
          content: "Hello",
          timestamp: new Date(at),
        })
        .execute();
    }
  });

  afterAll(async () => {
    if (serverTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = serverTimezone;
    if (process.env.RUN_DB_INTEGRATION !== "1") return;
    await clearTenantConnection(companyId);
    await sql
      .raw(`DROP SCHEMA IF EXISTS "${getSchemaName(companyId)}" CASCADE`)
      .execute(db);
  });

  for (const timezone of ["UTC", "Asia/Dhaka", "America/New_York"]) {
    integrationTest(
      `fall on the right day with the server in ${timezone}`,
      async () => {
        process.env.TZ = timezone;

        const contacts = await getNewContactsTrend(companyId, start, end);
        expect(contacts).toEqual([
          { date: "2026-03-01", count: 0, cumulativeTotal: 1 },
          { date: "2026-03-02", count: 2, cumulativeTotal: 3 },
          { date: "2026-03-03", count: 0, cumulativeTotal: 3 },
          { date: "2026-03-04", count: 1, cumulativeTotal: 4 },
        ]);

        const messages = await getMessageStats(companyId, start, end);
        expect(messages).toEqual([
          { date: "2026-03-01", sent: 0, received: 0 },
          { date: "2026-03-02", sent: 1, received: 1 },
          { date: "2026-03-03", sent: 0, received: 0 },
          { date: "2026-03-04", sent: 0, received: 1 },
        ]);

        const engagement = await getEngagementTrend(companyId, start, end);
        expect(
          engagement.map((day) => [
            day.date,
            day.messagesSent,
            day.messagesReceived,
            day.responseRate,
          ]),
        ).toEqual([
          ["2026-03-01", 0, 0, 0],
          ["2026-03-02", 1, 1, 100],
          ["2026-03-03", 0, 0, 0],
          ["2026-03-04", 0, 1, 0],
        ]);
      },
    );
  }
});
