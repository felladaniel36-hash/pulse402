/**
 * oracle-pricer.ts — Reflector Pulse XLM/USD quotes + USD → stroop conversion.
 *
 * Design notes (Day 2):
 *  - ReflectorPulse updates on 5-minute buckets → default freshness gate 900s.
 *  - Last-good-quote cache: transient RPC failures within the freshness window
 *    degrade to a cached quote (marked `cached: true`) instead of a false 503.
 *  - usdToStroops() is deterministic: floor(usd / xlmUsd * 1e7), min 1 stroop.
 */
import { PulseClient } from "@reflector/contract-client";

export type Quote = {
  /** USD value of 1 XLM */
  priceUsd: number;
  rawPrice: string;
  decimals: number;
  timestampSecs: number;
  ageSecs: number;
  cached: boolean;
};

export class OracleUnavailableError extends Error {
  readonly code = "ORACLE_UNAVAILABLE" as const;
  constructor(message: string) {
    super(message);
    this.name = "OracleUnavailableError";
  }
}

export class StaleQuoteError extends Error {
  readonly code = "STALE_QUOTE" as const;
  constructor(
    readonly ageSecs: number,
    readonly maxAgeSecs: number,
  ) {
    super(`Oracle quote is ${ageSecs}s old (max allowed ${maxAgeSecs}s)`);
    this.name = "StaleQuoteError";
  }
}

export type RawQuote = { rawPrice: bigint; timestampSecs: number; decimals: number };

export type PricerOptions = {
  contractId: string;
  rpcUrl: string;
  publicKey: string;
  networkPassphrase?: string;
  maxAgeSecs?: number;
  ticker?: string;
  /** Injectable clock (seconds) for tests */
  nowSecs?: () => number;
  /** Injectable raw fetch for tests */
  fetchRawQuote?: () => Promise<RawQuote>;
};

export type OraclePricer = { getQuote(): Promise<Quote> };

const STROOPS_PER_XLM = 10_000_000;

/** Deterministic USD → XLM stroops. floor(usd / xlmUsdPrice * 1e7). */
export function usdToStroops(usdAmount: string | number, xlmUsdPrice: number): string {
  const usd = typeof usdAmount === "string" ? Number(usdAmount) : usdAmount;
  if (!Number.isFinite(usd) || usd <= 0) {
    throw new Error(`Invalid USD amount: ${usdAmount}`);
  }
  if (!Number.isFinite(xlmUsdPrice) || xlmUsdPrice <= 0) {
    throw new Error(`Invalid XLM/USD price: ${xlmUsdPrice}`);
  }
  const stroops = Math.floor((usd / xlmUsdPrice) * STROOPS_PER_XLM);
  if (stroops < 1) {
    throw new Error(`USD amount ${usd} rounds to 0 stroops at price ${xlmUsdPrice}`);
  }
  return String(stroops);
}

export function createOraclePricer(opts: PricerOptions): OraclePricer {
  const maxAgeSecs = opts.maxAgeSecs ?? 900;
  const ticker = opts.ticker ?? "XLM";
  const nowSecs = opts.nowSecs ?? (() => Math.floor(Date.now() / 1000));
  let lastGood: Quote | null = null;

  const fetchRawQuote =
    opts.fetchRawQuote ??
    (async (): Promise<RawQuote> => {
      const client = new PulseClient({
        publicKey: opts.publicKey,
        rpcUrl: opts.rpcUrl,
        contractId: opts.contractId,
        networkPassphrase: opts.networkPassphrase ?? "Test SDF September 2015",
      });
      const [decimals, data] = await Promise.all([client.decimals(), client.lastPrice(ticker)]);
      if (!data) throw new Error(`Reflector returned no ${ticker} price`);
      return { rawPrice: data.price, timestampSecs: Number(data.timestamp), decimals };
    });

  async function getQuote(): Promise<Quote> {
    let raw: RawQuote;
    try {
      raw = await fetchRawQuote();
    } catch (err) {
      // Fallback: serve last-good quote if it is still inside the freshness window
      if (lastGood && nowSecs() - lastGood.timestampSecs <= maxAgeSecs) {
        return { ...lastGood, cached: true, ageSecs: nowSecs() - lastGood.timestampSecs };
      }
      throw new OracleUnavailableError(
        `Oracle fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const ageSecs = nowSecs() - raw.timestampSecs;
    // small negative tolerance for clock skew; buckets are floored to now
    if (ageSecs > maxAgeSecs || ageSecs < -60) {
      throw new StaleQuoteError(ageSecs, maxAgeSecs);
    }

    const priceUsd = Number(raw.rawPrice) / 10 ** raw.decimals;
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      throw new OracleUnavailableError(`Non-positive oracle price: ${priceUsd}`);
    }

    lastGood = {
      priceUsd,
      rawPrice: raw.rawPrice.toString(),
      decimals: raw.decimals,
      timestampSecs: raw.timestampSecs,
      ageSecs: Math.max(0, ageSecs),
      cached: false,
    };
    return lastGood;
  }

  return { getQuote };
}
