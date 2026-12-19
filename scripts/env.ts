import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/** Minimal .env loader (no dependency). Does not override existing env vars. */
export function loadEnv(): void {
  const p = resolve(process.cwd(), ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, k, v] = m;
    if (process.env[k] === undefined && v.length > 0) process.env[k] = v;
  }
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing required env var: ${name}. Run \`npm run setup\` first.`);
    process.exit(1);
  }
  return v;
}

export const TESTNET_PASSPHRASE = "Test SDF September 2015";
export const STELLAR_EXPERT_TESTNET = "https://stellar.expert/explorer/testnet";
