import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayHandler } from "../src/lib/gateway";
import { createRegistry, defaultSeed } from "../src/lib/registry";
import { StaleQuoteError, usdToStroops, type OraclePricer, type Quote } from "../src/lib/oracle-pricer";

const PAY_TO = Keypair.random().publicKey();
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const PRICE_USD = 0.115306;

const stubQuote = (over: Partial<Quote> = {}): Quote => ({
  priceUsd: PRICE_USD,
  rawPrice: "11530576567224",
  decimals: 14,
  timestampSecs: 1_800_000_000 - 100,
  ageSecs: 100,
  cached: false,
  ...over,
});

const stubPricer = (q: Quote | Error): OraclePricer => ({
  getQuote: async () => {
    if (q instanceof Error) throw q;
    return q;
  },
});

function makeHandler(pricer: OraclePricer) {
  return createGatewayHandler({
    registry: createRegistry(defaultSeed(PAY_TO)),
    pricer,
    facilitatorSecret: Keypair.random().secret(), // never used in 402-only tests
    xlmSacContract: XLM_SAC,
  });
}

function decodeRequired(res: Response): { x402Version: number; accepts: Array<Record<string, unknown>> } {
  const header = res.headers.get("PAYMENT-REQUIRED");
  expect(header).toBeTruthy();
  return JSON.parse(Buffer.from(header!, "base64").toString("utf8"));
}

describe("gateway smoke — 402 challenge", () => {
  it("returns 404 for unknown slug", async () => {
    const handle = makeHandler(stubPricer(stubQuote()));
    const res = await handle(new Request("http://test/api/gateway/nope"), "nope");
    expect(res.status).toBe(404);
  });

  it("returns 402 with a well-formed v2 PAYMENT-REQUIRED header", async () => {
    const handle = makeHandler(stubPricer(stubQuote()));
    const res = await handle(new Request("http://test/api/gateway/fx-oracle"), "fx-oracle");

    expect(res.status).toBe(402);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const terms = decodeRequired(res);
    expect(terms.x402Version).toBe(2);
    expect(terms.accepts).toHaveLength(1);

    const req = terms.accepts[0];
    expect(req.network).toBe("stellar:testnet"); // CAIP-2 identifier
    expect(req.scheme).toBe("exact");
    expect(req.asset).toBe(XLM_SAC); // native XLM via SAC
    expect(req.payTo).toBe(PAY_TO);
    expect(req.extra).toMatchObject({ areFeesSponsored: true });
    expect(req.maxTimeoutSeconds).toBe(60);

    // amount = floor($0.01 / $0.115306 * 1e7)
    expect(req.amount).toBe(usdToStroops("0.01", PRICE_USD));
    expect(req.amount).toBe("867257");
  });

  it("body explains the price and includes oracle quote metadata", async () => {
    const handle = makeHandler(stubPricer(stubQuote()));
    const res = await handle(new Request("http://test/api/gateway/fx-oracle"), "fx-oracle");
    const body = await res.json();
    expect(body.error).toBe("Payment Required");
    expect(body.message).toContain("$0.01");
    expect(body.quote.priceUsd).toBeCloseTo(PRICE_USD);
  });

  it("returns 503 when the oracle is stale (honest fail-closed)", async () => {
    const handle = makeHandler(stubPricer(new StaleQuoteError(5000, 900)));
    const res = await handle(new Request("http://test/api/gateway/fx-oracle"), "fx-oracle");
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("STALE_QUOTE");
  });

  it("prices different endpoints differently", async () => {
    const handle = makeHandler(stubPricer(stubQuote()));
    const fx = decodeRequired(
      await handle(new Request("http://t/api/gateway/fx-oracle"), "fx-oracle"),
    );
    const audit = decodeRequired(
      await handle(new Request("http://t/api/gateway/code-audit"), "code-audit"),
    );
    expect(fx.accepts[0].amount).toBe("867257"); // $0.01
    expect(audit.accepts[0].amount).toBe(String(Math.floor((0.05 / PRICE_USD) * 1e7))); // $0.05
  });
});
