/**
 * payloads.ts — resource payloads returned after successful settlement.
 * fx-snapshot pulls the LIVE oracle quote; the other two are static fixtures
 * and are labeled as such (honest demo payloads, per README policy).
 */
import type { Endpoint } from "./registry";
import type { OraclePricer, Quote } from "./oracle-pricer";

export type PayloadResult = { data: Record<string, unknown>; isDemoFixture: boolean };

export async function buildPayload(endpoint: Endpoint, pricer: OraclePricer): Promise<PayloadResult> {
  switch (endpoint.demoKind) {
    case "fx-snapshot": {
      try {
        const quote: Quote = await pricer.getQuote();
        return {
          data: {
            asset: "XLM",
            xlmUsd: quote.priceUsd,
            rawPrice: quote.rawPrice,
            decimals: quote.decimals,
            oracleTimestamp: new Date(quote.timestampSecs * 1000).toISOString(),
            oracleAgeSeconds: quote.ageSecs,
            servedFromCache: quote.cached,
            source: "Reflector Pulse — stellar:testnet",
            note: "Live oracle quote. Pricing of this request was derived from the same feed.",
          },
          isDemoFixture: false,
        };
      } catch {
        return {
          data: {
            asset: "XLM",
            source: "Reflector Pulse — stellar:testnet",
            note: "Oracle unavailable at payload time; showing failure honestly.",
            error: "ORACLE_UNAVAILABLE",
          },
          isDemoFixture: false,
        };
      }
    }
    case "code-audit":
      return {
        data: {
          score: 87,
          findings: [
            { severity: "low", issue: "Unused import in utils.ts" },
            { severity: "info", issue: "Consider extracting magic number 60 (ledger window)" },
          ],
          note: "DEMO FIXTURE — not a real audit. Sample payload for the playground.",
        },
        isDemoFixture: true,
      };
    case "market-brief":
      return {
        data: {
          headlines: [
            "Stellar monthly payment volume reached $18.5B in October",
            "Tokenized funds on Stellar surpassed $5B",
          ],
          note: "DEMO FIXTURE — static sample payload for the playground.",
        },
        isDemoFixture: true,
      };
  }
}
