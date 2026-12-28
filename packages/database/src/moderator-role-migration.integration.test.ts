import { expect, test } from "bun:test";
import { sql } from "kysely";
import { createDatabase } from "./client.js";
import { up } from "./migrations/128_add_moderator_role.js";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

integrationTest(
  "adding the moderator keeps the access members already have",
  async () => {
    const database = createDatabase(process.env.DATABASE_URL as string);
    const schema = "moderator_role_test";
    try {
      await sql`DROP SCHEMA IF EXISTS ${sql.id(schema)} CASCADE`.execute(
        database,
      );
      await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(database);
      await database.connection().execute(async (db) => {
        await sql`SET search_path TO ${sql.id(schema)}`.execute(db);
        await sql`
          CREATE TYPE member_role AS ENUM ('owner', 'admin', 'member')
        `.execute(db);
        for (const table of ["company_members", "invitations"]) {
          await sql`
            CREATE TABLE ${sql.table(table)}
              (id int PRIMARY KEY, role member_role, permissions jsonb)
          `.execute(db);
          await sql`
            INSERT INTO ${sql.table(table)} VALUES
              (1, 'member', NULL),
              (2, 'member', '{"can_manage_orders": true, "can_export": true}'),
              (3, 'member', '{"can_send_bulk_messages": false}'),
              (4, 'admin', '{}')
          `.execute(db);
        }
        await up(db);
        for (const table of ["company_members", "invitations"]) {
          const { rows } = await sql<{ permissions: unknown }>`
            SELECT permissions FROM ${sql.table(table)} ORDER BY id
          `.execute(db);
          expect(rows.map((row) => row.permissions)).toEqual([
            {
              can_send_bulk_messages: true,
              can_add_customers: false,
              can_add_orders: false,
            },
            {
              can_send_bulk_messages: true,
              can_add_customers: false,
              can_manage_orders: true,
              can_export: true,
            },
            {
              can_send_bulk_messages: false,
              can_add_customers: false,
              can_add_orders: false,
            },
            {},
          ]);
        }
        await sql`
          INSERT INTO company_members VALUES (5, 'moderator', '{}')
        `.execute(db);
        await sql`RESET search_path`.execute(db);
      });
    } finally {
      await sql`DROP SCHEMA IF EXISTS ${sql.id(schema)} CASCADE`.execute(
        database,
      );
      await database.destroy();
    }
  },
);
