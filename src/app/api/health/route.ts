import { getGatewayHandler } from "../../../lib/gateway-instance";
import { createOraclePricer } from "../../../lib/oracle-pricer";

export const dynamic = "force-dynamic";

type Health = {
  ok: boolean;
  network: string;
  time: string;
  oracle: { status: "fresh" | "cached" | "unavailable"; priceUsd?: number; ageSecs?: number; error?: string };
  facilitator: { address?: string; xlmBalance?: string; status: "ok" | "low" | "unknown" };
};

export async function GET() {
  const h: Health = {
    ok: true,
    network: "stellar:testnet",
    time: new Date().toISOString(),
    oracle: { status: "unavailable" },
    facilitator: { status: "unknown" },
  };

  // Oracle freshness
  try {
    if (process.env.REFLECTOR_PULSE_CONTRACT_ID && process.env.PAY_TO_PUBLIC) {
      const pricer = createOraclePricer({
        contractId: process.env.REFLECTOR_PULSE_CONTRACT_ID,
        rpcUrl: process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org",
        publicKey: process.env.PAY_TO_PUBLIC,
        maxAgeSecs: Number(process.env.ORACLE_MAX_AGE_SECS ?? 900),
      });
      const q = await pricer.getQuote();
      h.oracle = { status: q.cached ? "cached" : "fresh", priceUsd: q.priceUsd, ageSecs: q.ageSecs };
    }
  } catch (err) {
    h.oracle = { status: "unavailable", error: err instanceof Error ? err.message : String(err) };
    h.ok = false;
  }

  // Facilitator balance (via Horizon) — warn under 100 XLM
  try {
    const facSecret = process.env.FACILITATOR_STELLAR_SECRET;
    if (facSecret) {
      const { Keypair } = await import("@stellar/stellar-sdk");
      const address = Keypair.fromSecret(facSecret).publicKey();
      const res = await fetch(`${process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org"}/accounts/${address}`);
      if (res.ok) {
        const json = (await res.json()) as { balances: Array<{ balance: string; asset_type: string }> };
        const native = json.balances.find((b) => b.asset_type === "native");
        const bal = Number(native?.balance ?? 0);
        h.facilitator = {
          address,
          xlmBalance: native?.balance,
          status: bal >= 100 ? "ok" : "low",
        };
      }
    }
  } catch {
    /* keep unknown */
  }

  // Touch the gateway singleton so misconfiguration surfaces here too
  try {
    getGatewayHandler();
  } catch (err) {
    h.ok = false;
    (h as Health & { config?: string }).config =
      err instanceof Error ? err.message : String(err);
  }

  return Response.json(h, { status: h.ok ? 200 : 503 });
}
