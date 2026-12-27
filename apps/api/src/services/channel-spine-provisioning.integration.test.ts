import { expect, test } from "bun:test";
import { db } from "@converra/database";

const integrationTest =
  process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;

/** The env module snapshots at import, so the signup runs in its own process. */
async function signUp(providers: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { db } = await import("@converra/database");
       const { createCompany } = await import("./src/services/company/core.ts");
       const { getSchemaName } = await import("./src/services/tenant.service.ts");
       const { isChannelSpineTenantReady } = await import("./src/services/channel-spine-readiness.service.ts");
       const { getTenantConnection } = await import("./src/services/tenant.service.ts");
       const { getChannelSpineWorkspaceAuthority } = await import("./src/services/channel-spine-authority.service.ts");
       const id = crypto.randomUUID();
       await db.insertInto("users").values({ id, email: id + "@example.com", name: "New owner", password_hash: "x" }).execute();
       const company = await createCompany({ name: "New shop" }, id);
       const authority = await getChannelSpineWorkspaceAuthority(company.id);
       const ready = await isChannelSpineTenantReady(getTenantConnection(company.id), company.id);
       await db.schema.dropSchema(getSchemaName(company.id)).cascade().execute();
       await db.deleteFrom("companies").where("id", "=", company.id).execute();
       await db.deleteFrom("users").where("id", "=", id).execute();
       console.log("RESULT" + JSON.stringify({ providers: authority.enabledProviders, writes: authority.writeAuthority, ready }));
       process.exit(0);`,
    ],
    {
      cwd: `${import.meta.dir}/../..`,
      env: { ...process.env, CHANNEL_SPINE_DEFAULT_PROVIDERS: providers },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const line = out.split("\n").find((entry) => entry.startsWith("RESULT"));
  if (!line) throw new Error(err || out);
  return JSON.parse(line.slice("RESULT".length));
}

integrationTest(
  "a new workspace can connect every channel, and existing ones are left alone",
  async () => {
    const flags = () =>
      db
        .selectFrom("channel_spine_workspace_flags")
        .selectAll()
        .orderBy("company_id")
        .execute();
    const before = await flags();
    expect(await signUp("telegram_bot,meta_cloud")).toEqual({
      providers: ["telegram_bot", "meta_cloud"],
      writes: "neutral",
      ready: true,
    });
    expect(await signUp("")).toMatchObject({ providers: [], writes: "legacy" });
    expect(await flags()).toEqual(before);
  },
  60_000,
);
