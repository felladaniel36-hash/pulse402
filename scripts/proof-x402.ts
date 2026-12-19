/**
 * x402 settlement proof — Day-1 make-or-break verification.
 *
 * Proves that @x402/stellar settles NATIVE XLM (via the Soroban Asset Contract)
 * end-to-end on Stellar Testnet:
 *
 *   402 requirements → client signs SEP-43 auth entry → facilitator verify
 *   → facilitator settle (real tx on-chain) → tx hash + Stellar Expert link
 *
 * Usage: npm run proof:x402
 */
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme as ClientScheme } from "@x402/stellar/exact/client";
import { ExactStellarScheme as FacilitatorScheme } from "@x402/stellar/exact/facilitator";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { loadEnv, requireEnv, STELLAR_EXPERT_TESTNET } from "./env";

loadEnv();

const NETWORK = "stellar:testnet";
const XLM_AMOUNT_STROOPS = "100000"; // 0.01 XLM (7 decimals)

async function horizonBalance(address: string): Promise<string> {
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`);
  if (!res.ok) return "n/a";
  const json = (await res.json()) as { balances: Array<{ balance: string; asset_type: string }> };
  const native = json.balances.find((b) => b.asset_type === "native");
  return native?.balance ?? "n/a";
}

async function main(): Promise<void> {
  const payerSecret = requireEnv("PAYER_STELLAR_SECRET");
  const facilitatorSecret = requireEnv("FACILITATOR_STELLAR_SECRET");
  const payTo = requireEnv("PAY_TO_PUBLIC");
  const asset = requireEnv("XLM_SAC_CONTRACT_ID");

  const payerSigner = createEd25519Signer(payerSecret, NETWORK);
  const facilitatorSigner = createEd25519Signer(facilitatorSecret, NETWORK);

  const requirements: PaymentRequirements = {
    scheme: "exact",
    network: NETWORK,
    asset,
    amount: XLM_AMOUNT_STROOPS,
    payTo,
    maxTimeoutSeconds: 60,
    extra: { areFeesSponsored: true },
  };

  console.log("Pulse402 x402 settlement proof (Stellar Testnet)");
  console.log(`  asset:  ${asset} (native XLM via SAC)`);
  console.log(`  amount: ${XLM_AMOUNT_STROOPS} stroops (0.01 XLM)`);
  console.log(`  payTo:  ${payTo}`);
  console.log(`  payTo balance before: ${await horizonBalance(payTo)} XLM\n`);

  // 1) Client builds + signs the payment (SEP-43 auth entry, simulated via RPC)
  console.log("[1/4] client.createPaymentPayload(2, requirements) ...");
  const t0 = Date.now();
  const clientScheme = new ClientScheme(payerSigner);
  const { x402Version, payload } = await clientScheme.createPaymentPayload(2, requirements);
  const paymentPayload: PaymentPayload = { x402Version, accepted: requirements, payload };
  console.log(`      ✓ signed auth entry in ${Date.now() - t0} ms`);

  // 2) Facilitator verifies (simulation + auth-entry + event checks)
  console.log("[2/4] facilitator.verify(...) ...");
  const facScheme = new FacilitatorScheme([facilitatorSigner]);
  const verify = await facScheme.verify(paymentPayload, requirements);
  if (!verify.isValid) {
    console.error("      ✗ INVALID:", verify.invalidReason, verify.invalidMessage ?? "");
    process.exit(2);
  }
  console.log(`      ✓ valid — payer ${verify.payer}`);

  // 3) Facilitator settles on-chain (sponsored fee)
  console.log("[3/4] facilitator.settle(...) — broadcasting ...");
  const settle = await facScheme.settle(paymentPayload, requirements);
  if (!settle.success) {
    console.error("      ✗ settle failed:", settle.errorReason, settle.errorMessage ?? "");
    process.exit(3);
  }
  console.log(`      ✓ settled — tx ${settle.transaction}`);

  // 4) Confirmation + balances
  console.log("[4/4] confirming balances ...");
  await new Promise((r) => setTimeout(r, 6000));
  console.log(`      payTo balance after:  ${await horizonBalance(payTo)} XLM`);

  console.log("\n══════════════════════════════════════════════");
  console.log("✓ XLM SAC SETTLEMENT VERIFIED ON TESTNET");
  console.log(`  tx hash:     ${settle.transaction}`);
  console.log(`  explorer:    ${STELLAR_EXPERT_TESTNET}/tx/${settle.transaction}`);
  console.log(`  network:     ${settle.network}`);
  console.log(`  payer:       ${paymentPayload.accepted.payTo ? verify.payer : "?"}`);
  console.log("══════════════════════════════════════════════");
}

main().catch((e) => {
  console.error("proof failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
