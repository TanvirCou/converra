import { expect, test } from "bun:test";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool } from "pg";
import { up as createFlags } from "./migrations/090_add_channel_spine_workspace_flags.js";
import {
  down,
  up,
} from "./migrations/113_enable_messenger_for_neutral_workspaces.js";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

integration(
  "Messenger is offered to neutral workspaces once, keeping their other providers",
  async () => {
    const adminUrl = new URL(process.env.DATABASE_URL!);
    if (!["localhost", "127.0.0.1"].includes(adminUrl.hostname)) {
      throw new Error("Local test database required");
    }
    const databaseName = `messenger_flags_${crypto.randomUUID().replaceAll("-", "")}`;
    const connect = (url: URL) =>
      new Kysely<unknown>({
        dialect: new PostgresDialect({
          pool: new Pool({ connectionString: url.toString(), max: 1 }),
        }),
      });
    const admin = connect(adminUrl);
    await sql`CREATE DATABASE ${sql.id(databaseName)}`.execute(admin);
    const testUrl = new URL(adminUrl);
    testUrl.pathname = `/${databaseName}`;
    const database = connect(testUrl);
    const neutral = crypto.randomUUID();
    const legacy = crypto.randomUUID();
    const already = crypto.randomUUID();
    const actor = crypto.randomUUID();

    const row = async (companyId: string) =>
      (
        await sql<{
          enabled_providers: string[];
          revision: string;
          provider_enable_revision: string | null;
        }>`SELECT enabled_providers, revision::text AS revision, provider_enable_revision
          FROM public.channel_spine_workspace_flags WHERE company_id = ${companyId}::uuid`.execute(
          database,
        )
      ).rows[0];

    try {
      await sql`CREATE TABLE public.companies (id UUID PRIMARY KEY)`.execute(
        database,
      );
      await sql`CREATE TABLE public.users (id UUID PRIMARY KEY)`.execute(
        database,
      );
      for (const id of [neutral, legacy, already]) {
        await sql`INSERT INTO public.companies (id) VALUES (${id}::uuid)`.execute(
          database,
        );
      }
      await sql`INSERT INTO public.users (id) VALUES (${actor}::uuid)`.execute(
        database,
      );
      await database.transaction().execute(createFlags);
      const insert = (
        companyId: string,
        authority: "neutral" | "legacy",
        providers: string[],
      ) =>
        sql`INSERT INTO public.channel_spine_workspace_flags
          (company_id, write_authority, write_authority_revision, enabled_providers,
           provider_enable_revision, created_by, updated_by)
          VALUES (${companyId}::uuid, ${authority},
            ${authority === "neutral" ? "seed" : null},
            ${sql`${providers}::text[]`},
            ${providers.length ? "seed" : null}, ${actor}::uuid, ${actor}::uuid)`.execute(
          database,
        );
      await insert(neutral, "neutral", ["telegram_bot"]);
      await insert(legacy, "legacy", []);
      await insert(already, "neutral", ["telegram_bot", "meta_cloud"]);

      await database.transaction().execute(up);

      // The neutral workspace gains Messenger and keeps Telegram.
      expect(await row(neutral)).toEqual({
        enabled_providers: ["telegram_bot", "meta_cloud"],
        revision: "2",
        provider_enable_revision: "migration:113_enable_messenger",
      });
      // A legacy workspace and one that already had it are not touched.
      expect(await row(legacy)).toMatchObject({
        enabled_providers: [],
        revision: "1",
      });
      expect(await row(already)).toMatchObject({
        enabled_providers: ["telegram_bot", "meta_cloud"],
        revision: "1",
      });
      // The change is audited like any other flag write.
      const audit = await sql<{ count: string }>`SELECT count(*)::text AS count
        FROM public.channel_spine_workspace_flag_audit
        WHERE company_id = ${neutral}::uuid AND revision = 2`.execute(database);
      expect(audit.rows[0]?.count).toBe("1");

      // Running it again changes nothing.
      await database.transaction().execute(up);
      expect((await row(neutral))?.revision).toBe("2");
      expect((await row(neutral))?.enabled_providers).toEqual([
        "telegram_bot",
        "meta_cloud",
      ]);

      // Down withdraws only what this migration granted.
      await database.transaction().execute(down);
      expect(await row(neutral)).toMatchObject({
        enabled_providers: ["telegram_bot"],
        revision: "3",
      });
      expect((await row(already))?.enabled_providers).toEqual([
        "telegram_bot",
        "meta_cloud",
      ]);
    } finally {
      await database.destroy();
      await sql`DROP DATABASE IF EXISTS ${sql.id(databaseName)} WITH (FORCE)`.execute(
        admin,
      );
      await admin.destroy();
    }
  },
  60_000,
);
