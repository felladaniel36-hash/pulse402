/**
 * gateway.ts — framework-agnostic HTTP 402 gateway core.
 *
 * Wire protocol (x402 v2, verified against @x402/fetch 2.34.0):
 *   1. GET without payment      → 402 + `PAYMENT-REQUIRED` header (base64 JSON PaymentRequired)
 *   2. Client retries           → `PAYMENT-SIGNATURE` header (base64 JSON PaymentPayload)
 *   3. verify() + settle()      → 200 + `PAYMENT-RESPONSE` header (base64 JSON SettleResponse)
 *
 * Payment terms are recomputed from the live oracle on BOTH hops; if the quote
 * moved between challenge and payment (rare — 5-min buckets), we reject with
 * 400 and a clear retry message rather than silently settling a stale price.
 */
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme as FacilitatorScheme } from "@x402/stellar/exact/facilitator";
import type { PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse } from "@x402/core/types";
import {
  OracleUnavailableError,
  StaleQuoteError,
  usdToStroops,
  type OraclePricer,
} from "./oracle-pricer";
import type { Registry } from "./registry";
import { buildPayload } from "./payloads";

export const NETWORK = "stellar:testnet" as const;
const MAX_TIMEOUT_SECONDS = 60;

export type GatewayConfig = {
  /** Only read access needed — satisfied by both test registries and the store */
  registry: Pick<Registry, "get" | "list">;
  pricer: OraclePricer;
  facilitatorSecret: string;
  xlmSacContract: string;
};

const b64encode = (obj: unknown): string => Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
const b64decode = (s: string): unknown => JSON.parse(Buffer.from(s, "base64").toString("utf8"));

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export function createGatewayHandler(cfg: GatewayConfig) {
  const facilitator = new FacilitatorScheme([createEd25519Signer(cfg.facilitatorSecret, NETWORK)]);

  return async function handle(req: Request, slug: string): Promise<Response> {
    const endpoint = await cfg.registry.get(slug);
    if (!endpoint) {
      return json(404, {
        error: "Not found",
        message: `No paywalled endpoint named '${slug}'`,
        available: (await cfg.registry.list()).map((e) => e.slug),
      });
    }

    // ── Price the request from the live oracle ─────────────────────────
    let amount: string;
    let quoteMeta: { priceUsd: number; ageSecs: number; cached: boolean };
    try {
      const quote = await cfg.pricer.getQuote();
      amount = usdToStroops(endpoint.priceUsd, quote.priceUsd);
      quoteMeta = { priceUsd: quote.priceUsd, ageSecs: quote.ageSecs, cached: quote.cached };
    } catch (err) {
      if (err instanceof StaleQuoteError || err instanceof OracleUnavailableError) {
        return json(503, {
          error: "Oracle price quote unavailable",
          code: err.code,
          message: err.message,
          retryAfterSeconds: 30,
        });
      }
      throw err;
    }

    const requirements: PaymentRequirements = {
      scheme: "exact",
      network: NETWORK,
      asset: cfg.xlmSacContract,
      amount,
      payTo: endpoint.payTo,
      maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
      extra: { areFeesSponsored: true },
    };
    const paymentRequired: PaymentRequired = {
      x402Version: 2,
      resource: {
        url: `/api/gateway/${slug}`,
        description: endpoint.name,
        mimeType: "application/json",
      },
      accepts: [requirements],
    };

    // ── Hop 1: no payment → 402 challenge ──────────────────────────────
    const signature = req.headers.get("PAYMENT-SIGNATURE");
    if (!signature) {
      return json(
        402,
        {
          error: "Payment Required",
          message: `${endpoint.name} costs $${endpoint.priceUsd}/call (≈ ${amount} stroops XLM at $${quoteMeta.priceUsd}/XLM)`,
          quote: quoteMeta,
          howTo: "Retry with the PAYMENT-SIGNATURE header (see @x402/fetch)",
        },
        { "PAYMENT-REQUIRED": b64encode(paymentRequired) },
      );
    }

    // ── Hop 2: verify + settle ─────────────────────────────────────────
    let payload: PaymentPayload;
    try {
      const decoded = b64decode(signature) as PaymentPayload;
      if (decoded?.x402Version !== 2 || !decoded.accepted || !decoded.payload) {
        return json(400, { error: "Malformed PAYMENT-SIGNATURE", detail: "expected x402Version 2 PaymentPayload" });
      }
      payload = decoded;
    } catch {
      return json(400, { error: "Malformed PAYMENT-SIGNATURE header (base64 JSON required)" });
    }

    const accepted = payload.accepted;
    if (accepted.amount !== requirements.amount || accepted.asset !== requirements.asset || accepted.payTo !== requirements.payTo) {
      return json(400, {
        error: "Payment terms changed since the 402 challenge",
        detail: `challenge was ${requirements.amount} stroops; signature carries ${accepted.amount}`,
        action: "Retry the request to get a fresh challenge",
      });
    }

    const verify = await facilitator.verify(payload, accepted);
    if (!verify.isValid) {
      return json(400, {
        error: "Payment verification failed",
        reason: verify.invalidReason,
        message: verify.invalidMessage,
      });
    }

    const settle = await facilitator.settle(payload, accepted);
    if (!settle.success) {
      return json(502, {
        error: "Settlement failed",
        reason: settle.errorReason,
        message: settle.errorMessage,
        transaction: settle.transaction,
      });
    }

    const { extensionResponses: _omit, ...buyerFacing } = settle as SettleResponse & {
      extensionResponses?: unknown;
    };
    const { data, isDemoFixture } = await buildPayload(endpoint, cfg.pricer);
    const receipt = {
      txHash: settle.transaction,
      network: settle.network,
      payer: verify.payer,
      amountStroops: accepted.amount,
      asset: accepted.asset,
      payTo: accepted.payTo,
      quote: quoteMeta,
      settledAt: new Date().toISOString(),
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${settle.transaction}`,
    };

    return json(200, { data, receipt, isDemoFixture }, { "PAYMENT-RESPONSE": b64encode(buyerFacing) });
  };
}
