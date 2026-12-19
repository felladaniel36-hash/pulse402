/**
 * proof-xray.ts — live proof of the X-Ray client runner.
 *
 * Demo A (guardrail): per-call cap set to 100 stroops → challenge must be
 *                    BLOCKED at stage 2 before any signing happens.
 * Demo B (full run):  real inspect → policy → sign → settle → stage 4 tx link,
 *                    exactly the event stream the workbench UI will render.
 *
 * Usage: npm run proof:xray        (requires `npm run dev` on :3000)
 */
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import type { PaymentRequired } from "@x402/core/types";
import {
  approveAndSettle,
  inspectChallenge,
  type RunnerConfig,
  type XRayEvent,
} from "../src/lib/x402/client-runner";
import { SpendSession, type SpendPolicy } from "../src/lib/guardrails/spend-policy";
import { loadEnv, requireEnv } from "./env";

loadEnv();

const BASE_URL = process.env.GATEWAY_URL ?? "http://localhost:3000";
const SLUG = process.argv[2] ?? "fx-oracle";

const STAGE_NAMES = ["", "402 Challenge", "Oracle Quote & Policy Guard", "SEP-43 Auth Signed", "200 OK + On-Chain Proof"];

function printEvent(e: XRayEvent): void {
  const icon = e.status === "ok" ? "✓" : e.status === "fail" ? "✗" : "·";
  const detail = e.detail ? ` — ${JSON.stringify(e.detail).slice(0, 160)}` : "";
  console.log(`  [${e.stage}] ${icon} ${STAGE_NAMES[e.stage]}: ${e.title}${detail}`);
}

async function main(): Promise<void> {
  const payerSecret = requireEnv("PAYER_STELLAR_SECRET");
  const xlmSac = requireEnv("XLM_SAC_CONTRACT_ID");
  const url = `${BASE_URL}/api/gateway/${SLUG}`;

  const scheme = new ExactStellarScheme(createEd25519Signer(payerSecret, "stellar:testnet"));
  const basePolicy = (maxPerCall: bigint): SpendPolicy => ({
    maxPerCallStroops: maxPerCall,
    sessionBudgetStroops: 50_000_000n, // 5 XLM
    allowedNetwork: "stellar:testnet",
    allowedAssets: [xlmSac],
  });

  const makeCfg = (policy: SpendPolicy, session = new SpendSession()): RunnerConfig => ({
    policy,
    session,
    createPayload: async (pr: PaymentRequired) => {
      const { x402Version, payload } = await scheme.createPaymentPayload(pr.x402Version, pr.accepts[0]);
      return { x402Version, accepted: pr.accepts[0], payload };
    },
    emit: printEvent,
  });

  console.log("═══ Demo A: guardrail rejection (cap = 100 stroops) ═══");
  console.log(`GET ${url}\n`);
  const blocked = await inspectChallenge(url, makeCfg(basePolicy(100n)));
  if (blocked.ok) {
    console.error("✗ expected the guardrail to BLOCK this challenge");
    process.exit(1);
  }
  console.log(`  → blocked with code ${blocked.event.detail?.code} BEFORE signing\n`);

  console.log("═══ Demo B: full manual run (cap = 1 XLM) ═══");
  const session = new SpendSession();
  const cfg = makeCfg(basePolicy(10_000_000n), session);
  const inspected = await inspectChallenge(url, cfg);
  if (!inspected.ok) {
    console.error("✗ inspect failed:", inspected.event.title, inspected.event.detail);
    process.exit(2);
  }
  const settled = await approveAndSettle(inspected.challenge, cfg);
  if (!settled.ok) {
    console.error("✗ settle failed:", settled.event.title, settled.event.detail);
    process.exit(3);
  }

  console.log("\n══════════════════════════════════════════════");
  console.log("✓ X-RAY ENGINE VERIFIED LIVE (4 stages, real settlement)");
  console.log(`  tx hash:      ${settled.receipt.txHash}`);
  console.log(`  explorer:     ${settled.receipt.explorerUrl}`);
  console.log(`  paid:         ${settled.receipt.amountStroops} stroops`);
  console.log(`  session spend: ${session.spentStroops} stroops`);
  console.log("══════════════════════════════════════════════");
}

main().catch((e) => {
  console.error("proof:xray failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
