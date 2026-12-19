import { describe, expect, it } from "vitest";
import type { PaymentRequirements } from "@x402/core/types";
import {
  evaluateChallenge,
  SpendSession,
  type SpendPolicy,
} from "../src/lib/guardrails/spend-policy";

const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const NOW = 1_800_000_000_000;

const policy = (over: Partial<SpendPolicy> = {}): SpendPolicy => ({
  maxPerCallStroops: 1_000_000n, // 0.1 XLM
  sessionBudgetStroops: 5_000_000n, // 0.5 XLM
  allowedNetwork: "stellar:testnet",
  allowedAssets: [XLM_SAC],
  ...over,
});

const req = (over: Partial<PaymentRequirements> = {}): PaymentRequirements => ({
  scheme: "exact",
  network: "stellar:testnet",
  asset: XLM_SAC,
  amount: "500000",
  payTo: "GDIHC3JQPHKFFJQXFR4CD3TMXUCOOLZCAS27EHNGKCTVO7MVCF2EBTVR",
  maxTimeoutSeconds: 60,
  extra: { areFeesSponsored: true },
  ...over,
});

const meta = (ageMs = 1000) => ({ receivedAtMs: NOW - ageMs });

describe("evaluateChallenge — accept", () => {
  it("allows a challenge within all limits", () => {
    const d = evaluateChallenge(req(), policy(), 0n, meta(), NOW);
    expect(d.allowed).toBe(true);
    if (d.allowed) expect(d.amountStroops).toBe(500_000n);
  });

  it("allows amounts exactly at the per-call cap", () => {
    const d = evaluateChallenge(req({ amount: "1000000" }), policy(), 0n, meta(), NOW);
    expect(d.allowed).toBe(true);
  });

  it("allows spend exactly up to the session budget", () => {
    // 4,500,000 spent + 500,000 = 5,000,000 = budget → allowed
    const d = evaluateChallenge(req(), policy(), 4_500_000n, meta(), NOW);
    expect(d.allowed).toBe(true);
  });
});

describe("evaluateChallenge — reject before signing", () => {
  it("rejects per-call cap violations", () => {
    const d = evaluateChallenge(req({ amount: "1000001" }), policy(), 0n, meta(), NOW);
    expect(d.allowed).toBe(false);
    if (!d.allowed) {
      expect(d.code).toBe("PER_CALL_CAP");
      expect(d.message).toContain("1000001");
    }
  });

  it("rejects when the cumulative session budget would be exceeded", () => {
    // 4,800,000 spent + 500,000 > 5,000,000
    const d = evaluateChallenge(req(), policy(), 4_800_000n, meta(), NOW);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.code).toBe("SESSION_BUDGET");
  });

  it("rejects expired challenges (older than maxTimeoutSeconds)", () => {
    const d = evaluateChallenge(req({ maxTimeoutSeconds: 60 }), policy(), 0n, meta(61_000), NOW);
    expect(d.allowed).toBe(false);
    if (!d.allowed) {
      expect(d.code).toBe("CHALLENGE_EXPIRED");
      expect(d.message).toContain("refresh before signing");
    }
  });

  it("rejects wrong network", () => {
    const d = evaluateChallenge(req({ network: "stellar:pubnet" }), policy(), 0n, meta(), NOW);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.code).toBe("WRONG_NETWORK");
  });

  it("rejects assets outside the allowlist", () => {
    const d = evaluateChallenge(
      req({ asset: "COTHERCONTRACTADDRESSXXXXXXXXXXXXXXXXXXXXXXXXXXX" }),
      policy(),
      0n,
      meta(),
      NOW,
    );
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.code).toBe("ASSET_NOT_ALLOWED");
  });

  it("rejects malformed amounts", () => {
    const d = evaluateChallenge(req({ amount: "not-a-number" }), policy(), 0n, meta(), NOW);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.code).toBe("MALFORMED_CHALLENGE");
  });

  it("rejects missing requirements", () => {
    const d = evaluateChallenge(undefined, policy(), 0n, meta(), NOW);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.code).toBe("MALFORMED_CHALLENGE");
  });
});

describe("SpendSession", () => {
  it("accumulates only what is recorded", () => {
    const s = new SpendSession();
    s.record(500_000n);
    s.record(250_000n);
    expect(s.spentStroops).toBe(750_000n);
    expect(s.remaining(5_000_000n)).toBe(4_250_000n);
    expect(s.percentSpent(5_000_000n)).toBe(15);
  });

  it("clamps percent at 100 and remaining at 0", () => {
    const s = new SpendSession();
    s.record(6_000_000n);
    expect(s.remaining(5_000_000n)).toBe(0n);
    expect(s.percentSpent(5_000_000n)).toBe(100);
  });

  it("rejects non-positive recordings and resets", () => {
    const s = new SpendSession();
    expect(() => s.record(0n)).toThrow();
    s.record(100n);
    s.reset();
    expect(s.spentStroops).toBe(0n);
  });
});
