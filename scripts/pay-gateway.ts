/**
 * pay-gateway.ts — end-to-end paying client against the local gateway.
 *
 * Uses the REAL @x402/fetch wrapper: unpaid GET → parses PAYMENT-REQUIRED →
 * signs SEP-43 auth entry → retries with PAYMENT-SIGNATURE → settles on-chain
 * → returns 200 with payload + PAYMENT-RESPONSE settlement proof.
 *
 * Usage: npm run proof:gateway            (defaults to http://localhost:3000)
 *        npm run proof:gateway -- <slug>
 */
import { wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { loadEnv, requireEnv } from "./env";

loadEnv();

const BASE_URL = process.env.GATEWAY_URL ?? "http://localhost:3000";
const SLUG = process.argv[2] ?? "fx-oracle";

async function main(): Promise<void> {
  const payerSecret = requireEnv("PAYER_STELLAR_SECRET");
  const xlmSac = requireEnv("XLM_SAC_CONTRACT_ID");

  const payFetch = wrapFetchWithPaymentFromConfig(fetch, {
    schemes: [
      {
        network: "stellar:testnet",
        client: new ExactStellarScheme(createEd25519Signer(payerSecret, "stellar:testnet")),
      },
    ],
    // Spend guardrails stay ON: opt into the native-XLM SAC asset with a
    // 1 XLM (10_000_000 stroops) per-payment cap instead of disabling checks.
    spendControls: {
      allowedAssets: [
        { network: "stellar:testnet", asset: xlmSac, maxAmountPerPayment: "10000000" },
      ],
    },
  });

  const url = `${BASE_URL}/api/gateway/${SLUG}`;
  console.log(`Pulse402 paying client → ${url}\n`);

  // 1) Unpaid request — expect 402 + PAYMENT-REQUIRED
  const unpaid = await fetch(url);
  const prHeader = unpaid.headers.get("PAYMENT-REQUIRED");
  console.log(`[1/2] unpaid GET → ${unpaid.status}`);
  if (unpaid.status !== 402 || !prHeader) {
    console.error("  ✗ expected 402 with PAYMENT-REQUIRED header");
    process.exit(1);
  }
  const terms = JSON.parse(Buffer.from(prHeader, "base64").toString("utf8"));
  const req0 = terms.accepts?.[0];
  console.log(`      terms: $${req0?.amount} stroops, asset ${String(req0?.asset).slice(0, 12)}…, payTo ${req0?.payTo}`);

  // 2) Paid request — real settlement
  const t0 = Date.now();
  const paid = await payFetch(url);
  const elapsed = Date.now() - t0;
  const body = await paid.text();
  console.log(`\n[2/2] paid GET → ${paid.status} in ${elapsed} ms`);

  const settleHeader = paid.headers.get("PAYMENT-RESPONSE");
  if (settleHeader) {
    const settle = decodePaymentResponseHeader(settleHeader);
    console.log(`      settlement proof: success=${settle.success} tx=${settle.transaction}`);
  }

  if (paid.status !== 200) {
    console.error(`  ✗ expected 200, got ${paid.status}:`, body);
    process.exit(2);
  }

  const json = JSON.parse(body);
  console.log("\n══════════════════════════════════════════════");
  console.log("✓ FULL HTTP 402 LOOP VERIFIED (challenge → pay → settle → 200)");
  console.log(`  tx hash:  ${json.receipt?.txHash}`);
  console.log(`  explorer: ${json.receipt?.explorerUrl}`);
  console.log(`  paid:     ${json.receipt?.amountStroops} stroops XLM ($${json.receipt?.quote?.priceUsd}/XLM oracle)`);
  console.log(`  payload:  ${JSON.stringify(json.data).slice(0, 140)}…`);
  console.log("══════════════════════════════════════════════");
}

main().catch((e) => {
  console.error("pay-gateway failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
