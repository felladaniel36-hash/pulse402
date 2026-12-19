/**
 * Oracle probe — Day-1 verification for the "Better Data" mixtape track.
 *
 * Reads the Reflector Pulse oracle on Stellar Testnet and answers:
 *   1. Does a live XLM price exist?
 *   2. What is the base asset (is the price actually USD-denominated)?
 *   3. What are the decimals / scaling?
 *   4. How old is the quote vs ORACLE_MAX_AGE_SECS (5-minute bucket check)?
 *
 * Usage: npm run oracle:probe
 */
import { PulseClient } from "@reflector/contract-client";
import { loadEnv, requireEnv, STELLAR_EXPERT_TESTNET } from "./env";

loadEnv();

const RPC_URL = process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org";
const CONTRACT_ID = requireEnv("REFLECTOR_PULSE_CONTRACT_ID");
const MAX_AGE_SECS = Number(process.env.ORACLE_MAX_AGE_SECS ?? 900);
const PASSPHRASE = "Test SDF September 2015";
const TICKER = "XLM";

async function main(): Promise<void> {
  // Simulation source: any existing testnet account (use payTo from setup)
  const publicKey = process.env.PAY_TO_PUBLIC;
  if (!publicKey) {
    console.error("Missing PAY_TO_PUBLIC — run `npm run setup` first.");
    process.exit(1);
  }

  const client = new PulseClient({ publicKey, rpcUrl: RPC_URL, contractId: CONTRACT_ID, networkPassphrase: PASSPHRASE });

  console.log(`Reflector Pulse probe — contract ${CONTRACT_ID}`);
  console.log(`RPC: ${RPC_URL}\n`);

  const started = Date.now();
  const [decimals, base, data] = await Promise.all([
    client.decimals(),
    client.base(),
    client.lastPrice(TICKER),
  ]);
  const latencyMs = Date.now() - started;

  console.log(`decimals():   ${decimals}`);
  console.log(`base():       tag=${base.tag} values=[${base.values.join(", ")}]`);
  console.log(`latency:      ${latencyMs} ms`);

  if (!data) {
    console.error(`\n✗ lastPrice("${TICKER}") returned NO DATA.`);
    console.error("  → The feed does not expose XLM on this contract. Check reflector.network/pulse");
    console.error("    and try the other testnet contracts before trusting any USD-pricing claim.");
    process.exit(2);
  }

  const priceNum = Number(data.price) / 10 ** decimals;
  const tsSecs = Number(data.timestamp);
  const nowSecs = Math.floor(Date.now() / 1000);
  const ageSecs = nowSecs - tsSecs;
  const bucket = Math.floor(tsSecs / 300) * 300;

  console.log(`\nlastPrice("${TICKER}"):`);
  console.log(`  raw price:      ${data.price}`);
  console.log(`  scaled price:   ${priceNum} (base asset units per 1 ${TICKER})`);
  console.log(`  timestamp:      ${tsSecs} → ${new Date(tsSecs * 1000).toISOString()}`);
  console.log(`  5-min bucket:   ${bucket} → ${new Date(bucket * 1000).toISOString()}`);
  console.log(`  age:            ${ageSecs}s (gate: ${MAX_AGE_SECS}s)`);

  const isUsdBase = /USD/i.test(base.values[0] ?? "");
  const isFresh = ageSecs >= 0 && ageSecs <= MAX_AGE_SECS;

  console.log(`\nVerdict:`);
  console.log(`  [${isUsdBase ? "PASS" : "FAIL"}] base asset looks USD-denominated → ${isUsdBase ? `1 ${TICKER} ≈ $${priceNum.toFixed(6)}` : `base is "${base.values[0]}" — NOT USD; pricing claim needs rework`}`);
  console.log(`  [${isFresh ? "PASS" : "FAIL"}] freshness: ${ageSecs}s old within ${MAX_AGE_SECS}s gate`);
  console.log(`  account: ${STELLAR_EXPERT_TESTNET}/account/${publicKey}`);

  if (!isUsdBase || !isFresh) process.exit(3);
  console.log("\n✓ Oracle track verified: live, USD-based, within freshness gate.");
}

main().catch((e) => {
  console.error("oracle probe failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
