import { describe, expect, it } from "vitest";
import {
  createOraclePricer,
  OracleUnavailableError,
  StaleQuoteError,
  usdToStroops,
} from "../src/lib/oracle-pricer";

describe("usdToStroops", () => {
  it("converts USD to XLM stroops deterministically (floor)", () => {
    // $0.01 at $0.50/XLM → 0.02 XLM → 200_000 stroops
    expect(usdToStroops("0.01", 0.5)).toBe("200000");
    // $1.00 at $1/XLM → 1 XLM → 10_000_000 stroops
    expect(usdToStroops("1", 1)).toBe("10000000");
  });

  it("floors fractional results", () => {
    // $0.01 at $0.115306/XLM → 867257.44… → 867257
    expect(usdToStroops("0.01", 0.115306)).toBe(String(Math.floor((0.01 / 0.115306) * 1e7)));
    expect(usdToStroops("0.01", 0.115306)).toBe("867257");
  });

  it("rejects invalid inputs", () => {
    expect(() => usdToStroops("0", 0.5)).toThrow(/Invalid USD amount/);
    expect(() => usdToStroops("-1", 0.5)).toThrow(/Invalid USD amount/);
    expect(() => usdToStroops("abc", 0.5)).toThrow(/Invalid USD amount/);
    expect(() => usdToStroops("0.01", 0)).toThrow(/Invalid XLM\/USD price/);
    expect(() => usdToStroops("0.01", Number.NaN)).toThrow(/Invalid XLM\/USD price/);
  });

  it("rejects amounts that round to zero stroops", () => {
    expect(() => usdToStroops("0.00000001", 100)).toThrow(/rounds to 0 stroops/);
  });
});

describe("createOraclePricer", () => {
  const NOW = 1_800_000_000;
  const opts = (over: Partial<Parameters<typeof createOraclePricer>[0]> = {}) => ({
    contractId: "CTEST",
    rpcUrl: "http://localhost",
    publicKey: "GTEST",
    nowSecs: () => NOW,
    ...over,
  });

  it("returns a fresh quote and marks it not cached", async () => {
    const pricer = createOraclePricer(
      opts({
        fetchRawQuote: async () => ({
          rawPrice: 1_153_057_656_7224n,
          timestampSecs: NOW - 120,
          decimals: 14,
        }),
      }),
    );
    const q = await pricer.getQuote();
    expect(q.priceUsd).toBeCloseTo(0.11530576567224, 10);
    expect(q.cached).toBe(false);
    expect(q.ageSecs).toBe(120);
  });

  it("rejects stale quotes beyond maxAge", async () => {
    const pricer = createOraclePricer(
      opts({
        maxAgeSecs: 900,
        fetchRawQuote: async () => ({ rawPrice: 1n, timestampSecs: NOW - 1000, decimals: 14 }),
      }),
    );
    await expect(pricer.getQuote()).rejects.toBeInstanceOf(StaleQuoteError);
  });

  it("falls back to last-good cache on RPC failure within the window", async () => {
    let calls = 0;
    const pricer = createOraclePricer(
      opts({
        fetchRawQuote: async () => {
          calls++;
          if (calls === 1) return { rawPrice: 2_000_000_000_0000n, timestampSecs: NOW - 60, decimals: 14 };
          throw new Error("RPC down");
        },
      }),
    );
    const first = await pricer.getQuote();
    expect(first.cached).toBe(false);

    const second = await pricer.getQuote(); // RPC fails → cache
    expect(second.cached).toBe(true);
    expect(second.priceUsd).toBe(first.priceUsd);
  });

  it("throws OracleUnavailableError when fetch fails with no usable cache", async () => {
    const pricer = createOraclePricer(
      opts({ fetchRawQuote: async () => { throw new Error("RPC down"); } }),
    );
    await expect(pricer.getQuote()).rejects.toBeInstanceOf(OracleUnavailableError);
  });

  it("does not serve a cache older than maxAge after failure", async () => {
    let calls = 0;
    let clock = NOW;
    const pricer = createOraclePricer(
      opts({
        nowSecs: () => clock,
        fetchRawQuote: async () => {
          calls++;
          if (calls === 1) return { rawPrice: 2_000_000_000_0000n, timestampSecs: clock - 60, decimals: 14 };
          throw new Error("RPC down");
        },
      }),
    );
    await pricer.getQuote();
    clock = NOW + 3600; // an hour later
    await expect(pricer.getQuote()).rejects.toBeInstanceOf(OracleUnavailableError);
  });
});
