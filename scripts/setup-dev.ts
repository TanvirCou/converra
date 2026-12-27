/**
 * Prepare a development checkout: one root .env with fresh random secrets, and
 * the credential files the containers mount. Safe to run again; it never
 * replaces a value you already set.
 *
 *   bun run setup
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const envPath = join(root, ".env");
const secret = (bytes = 48) => randomBytes(bytes).toString("base64");

let env = readFileSync(
  existsSync(envPath) ? envPath : join(root, ".env.example"),
  "utf8",
);
const read = (name: string) =>
  env.match(new RegExp(`^${name}=(.*)$`, "m"))?.[1].trim() ?? "";
const fillBlank = (name: string, value: string) => {
  if (read(name)) return;
  const line = `${name}=${value}`;
  const blank = new RegExp(`^${name}=.*$`, "m");
  env = blank.test(env)
    ? env.replace(blank, () => line)
    : `${env.trimEnd()}\n${line}\n`;
  console.log(`  generated ${name}`);
};

console.log(existsSync(envPath) ? "Checking .env" : "Creating .env");
fillBlank("JWT_SECRET", secret());
fillBlank("CENTRIFUGO_TOKEN_HMAC_SECRET", secret());
if (!read("CHANNEL_CREDENTIAL_ENCRYPTION_KEYS")) {
  fillBlank("CHANNEL_CREDENTIAL_ENCRYPTION_KEYS", `v1:${secret(32)}`);
  fillBlank("CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION", "v1");
}
writeFileSync(envPath, env, { mode: 0o600 });

const runtime = join(root, ".dev-runtime");
mkdirSync(runtime, { recursive: true });
for (const name of [
  "POSTGRES_PASSWORD",
  "WORKER_POSTGRES_PASSWORD",
  "NATS_SERVICE_PASSWORD",
  "NATS_WORKER_PASSWORD",
]) {
  const value = read(name);
  if (!value) throw new Error(`${name} is missing from .env`);
  writeFileSync(join(runtime, name.toLowerCase()), value, { mode: 0o600 });
}
console.log("Development configuration is ready.");
