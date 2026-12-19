/**
 * Pulse402 setup — generates and funds three Stellar Testnet accounts:
 *   1. FACILITATOR  — pays settlement fees (embedded facilitator signer)
 *   2. PAYER        — the buyer/agent that pays for x402 requests
 *   3. PAY_TO       — the API creator's receiving address
 *
 * Writes secrets to .env (gitignored). TESTNET ONLY — never fund on mainnet.
 *
 * Usage: npm run setup          (idempotent: skips accounts that already exist in .env)
 *        npm run setup -- --force   (regenerate all keys)
 */
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { loadEnv, STELLAR_EXPERT_TESTNET } from "./env";

loadEnv();

const FORCE = process.argv.includes("--force");
const FRIENDBOT = "https://friendbot.stellar.org/?addr=";

async function friendbot(address: string): Promise<void> {
  const res = await fetch(FRIENDBOT + address);
  if (res.ok) return;
  const body = await res.text();
  if (body.includes("rate limit") || res.status === 429) {
    console.warn(`  friendbot rate-limited for ${address} — waiting 15s and retrying once...`);
    await new Promise((r) => setTimeout(r, 15_000));
    const retry = await fetch(FRIENDBOT + address);
    if (retry.ok) return;
    throw new Error(`friendbot retry failed (${retry.status}): ${await retry.text()}`);
  }
  throw new Error(`friendbot failed (${res.status}) for ${address}: ${body}`);
}

async function accountExists(address: string): Promise<boolean> {
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`);
  return res.ok;
}

function upsertEnv(key: string, value: string): void {
  const p = resolve(process.cwd(), ".env");
  let content = existsSync(p) ? readFileSync(p, "utf8") : "";
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, "m");
  if (re.test(content)) content = content.replace(re, line);
  else content = content.trimEnd() + `\n${line}\n`;
  writeFileSync(p, content);
}

async function ensureAccount(label: string, envSecretKey: string, envPubKey?: string): Promise<string> {
  const existingSecret = process.env[envSecretKey];
  if (existingSecret && !FORCE) {
    const kp = Keypair.fromSecret(existingSecret);
    if (await accountExists(kp.publicKey())) {
      console.log(`✓ ${label}: already funded — ${kp.publicKey()}`);
      return kp.publicKey();
    }
    console.log(`↻ ${label}: key exists but account not on ledger — re-funding...`);
    await friendbot(kp.publicKey());
    console.log(`✓ ${label}: funded — ${kp.publicKey()}`);
    return kp.publicKey();
  }
  const kp = Keypair.random();
  console.log(`+ ${label}: generated — ${kp.publicKey()}`);
  await friendbot(kp.publicKey());
  console.log(`✓ ${label}: funded via friendbot`);
  upsertEnv(envSecretKey, kp.secret());
  if (envPubKey) upsertEnv(envPubKey, kp.publicKey());
  return kp.publicKey();
}

async function main(): Promise<void> {
  console.log("Pulse402 setup — Stellar Testnet\n");

  // Bootstrap .env from .env.example (public defaults, no secrets)
  const envPath = resolve(process.cwd(), ".env");
  const examplePath = resolve(process.cwd(), ".env.example");
  if (!existsSync(envPath) && existsSync(examplePath)) {
    writeFileSync(envPath, readFileSync(examplePath, "utf8"));
    console.log("Created .env from .env.example\n");
  }

  const facilitator = await ensureAccount("FACILITATOR", "FACILITATOR_STELLAR_SECRET");
  const payer = await ensureAccount("PAYER", "PAYER_STELLAR_SECRET");
  const payTo = await ensureAccount("PAY_TO", "PAY_TO_STELLAR_SECRET", "PAY_TO_PUBLIC");

  console.log("\nAccounts (Testnet):");
  console.log(`  facilitator  ${facilitator}  ${STELLAR_EXPERT_TESTNET}/account/${facilitator}`);
  console.log(`  payer        ${payer}  ${STELLAR_EXPERT_TESTNET}/account/${payer}`);
  console.log(`  payTo        ${payTo}  ${STELLAR_EXPERT_TESTNET}/account/${payTo}`);
  console.log("\nDone. Next: npm run oracle:probe; npm run proof:x402");
}

main().catch((e) => {
  console.error("setup failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
