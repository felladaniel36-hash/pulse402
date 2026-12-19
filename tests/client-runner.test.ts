import { describe, expect, it, vi } from "vitest";
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from "@x402/core/types";
import {
  approveAndSettle,
  inspectChallenge,
  runAutonomous,
  type RunnerConfig,
  type XRayEvent,
} from "../src/lib/x402/client-runner";
import { SpendSession, type SpendPolicy } from "../src/lib/guardrails/spend-policy";

const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const NOW = 1_800_000_000_000;

const policy = (over: Partial<SpendPolicy> = {}): SpendPolicy => ({
  maxPerCallStroops: 1_000_000n,
  sessionBudgetStroops: 5_000_000n,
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

const paymentRequired = (r: PaymentRequirements = req()): PaymentRequired => ({
  x402Version: 2,
  resource: { url: "/api/gateway/fx-oracle", description: "test" },
  accepts: [r],
});

const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64");

function response402(r: PaymentRequirements = req(), body: unknown = { quote: { priceUsd: 0.115 } }): Response {
  return new Response(JSON.stringify(body), {
    status: 402,
    headers: { "PAYMENT-REQUIRED": b64(paymentRequired(r)), "Content-Type": "application/json" },
  });
}

const fakePayload = (r: PaymentRequirements = req()): PaymentPayload => ({
  x402Version: 2,
  accepted: r,
  payload: { signature: "abc", authEntry: "xdr" },
});

function makeCfg(over: Partial<RunnerConfig> = {}): { cfg: RunnerConfig; events: XRayEvent[]; session: SpendSession } {
  const events: XRayEvent[] = [];
  const session = new SpendSession();
  const cfg: RunnerConfig = {
    policy: policy(),
    session,
    createPayload: vi.fn(async () => fakePayload()),
    fetchImpl: vi.fn(),
    now: () => NOW,
    emit: (e) => events.push(e),
    ...over,
  };
  return { cfg, events, session };
}

describe("inspectChallenge", () => {
  it("decodes the 402 and passes policy → challenge + stages 1-2 ok", async () => {
    const { cfg, events } = makeCfg({
      fetchImpl: vi.fn(async () => response402()),
    });
    const out = await inspectChallenge("http://t/api/gateway/fx-oracle", cfg);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.challenge.requirements.amount).toBe("500000");
      expect(out.challenge.paymentRequired.x402Version).toBe(2);
    }
    expect(events.map((e) => [e.stage, e.status])).toEqual([
      [1, "ok"],
      [2, "ok"],
    ]);
    expect(events[0].detail?.network).toBe("stellar:testnet");
  });

  it("fails stage 1 on non-402", async () => {
    const { cfg, events } = makeCfg({
      fetchImpl: vi.fn(async () => new Response("nope", { status: 500 })),
    });
    const out = await inspectChallenge("http://t/x", cfg);
    expect(out.ok).toBe(false);
    expect(events[0]).toMatchObject({ stage: 1, status: "fail" });
  });

  it("fails stage 1 when PAYMENT-REQUIRED header missing", async () => {
    const { cfg, events } = makeCfg({
      fetchImpl: vi.fn(async () => new Response("{}", { status: 402 })),
    });
    const out = await inspectChallenge("http://t/x", cfg);
    expect(out.ok).toBe(false);
    expect(events[0]).toMatchObject({ stage: 1, status: "fail" });
  });

  it("blocks at stage 2 on per-call cap — createPayload never called", async () => {
    const createPayload = vi.fn(async () => fakePayload());
    const { cfg, events } = makeCfg({
      policy: policy({ maxPerCallStroops: 100n }),
      createPayload,
      fetchImpl: vi.fn(async () => response402()),
    });
    const out = await inspectChallenge("http://t/x", cfg);
    expect(out.ok).toBe(false);
    expect(events.at(-1)).toMatchObject({
      stage: 2,
      status: "fail",
      detail: { code: "PER_CALL_CAP" },
    });
    expect(createPayload).not.toHaveBeenCalled();
  });
});

describe("approveAndSettle", () => {
  async function okChallenge(cfg: RunnerConfig) {
    const inspected = await inspectChallenge("http://t/x", cfg);
    if (!inspected.ok) throw new Error("inspect failed");
    return inspected.challenge;
  }

  it("signs, settles with PAYMENT-SIGNATURE, emits stage 3-4, records spend", async () => {
    const events: XRayEvent[] = [];
    const session = new SpendSession();
    const createPayload = vi.fn(async () => fakePayload());
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response402())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { hello: "world" },
            receipt: {
              txHash: "deadbeef",
              network: "stellar:testnet",
              amountStroops: "500000",
            },
          }),
          {
            status: 200,
            headers: {
              "PAYMENT-RESPONSE": b64({ success: true, transaction: "deadbeef", network: "stellar:testnet" }),
              "Content-Type": "application/json",
            },
          },
        ),
      );
    const cfg = makeCfg({ createPayload, fetchImpl, session, emit: (e) => events.push(e) }).cfg;

    const challenge = await okChallenge(cfg);
    const out = await approveAndSettle(challenge, cfg);

    expect(out.ok).toBe(true);
    if (out.ok) expect(out.receipt.txHash).toBe("deadbeef");

    // second fetch carried the PAYMENT-SIGNATURE header
    const retryInit = fetchImpl.mock.calls[1][1] as RequestInit;
    expect(retryInit.headers).toHaveProperty("PAYMENT-SIGNATURE");

    expect(session.spentStroops).toBe(500_000n);
    expect(events.map((e) => [e.stage, e.status])).toEqual([
      [1, "ok"],
      [2, "ok"],
      [3, "ok"],
      [4, "ok"],
    ]);
  });

  it("rejects at approval when the session filled since inspect — no signing", async () => {
    const createPayload = vi.fn(async () => fakePayload());
    const { cfg } = makeCfg({ createPayload, fetchImpl: vi.fn(async () => response402()) });
    const challenge = await okChallenge(cfg);

    cfg.session.record(4_800_000n); // budget 5,000,000 — now only 200,000 left
    const out = await approveAndSettle(challenge, cfg);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.event.detail?.code).toBe("SESSION_BUDGET");
    expect(createPayload).not.toHaveBeenCalled();
  });

  it("fails stage 4 on terms-changed 400 and does NOT record spend", async () => {
    const session = new SpendSession();
    const { cfg } = makeCfg({
      session,
      fetchImpl: vi
        .fn()
        .mockResolvedValueOnce(response402())
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ error: "Payment terms changed since the 402 challenge", action: "retry" }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          ),
        ),
    });
    const challenge = await okChallenge(cfg);
    const out = await approveAndSettle(challenge, cfg);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.event.stage).toBe(4);
      expect(out.event.detail?.termsChanged).toBe(true);
    }
    expect(session.spentStroops).toBe(0n);
  });

  it("fails stage 4 when 200 carries no tx hash", async () => {
    const { cfg } = makeCfg({
      fetchImpl: vi
        .fn()
        .mockResolvedValueOnce(response402())
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: {} }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
    });
    const challenge = await okChallenge(cfg);
    const out = await approveAndSettle(challenge, cfg);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.event.title).toContain("no transaction hash");
  });
});

describe("runAutonomous", () => {
  it("stops at the first failure and reports partial success", async () => {
    const session = new SpendSession();
    let call = 0;
    const fetchImpl = vi.fn(async () => {
      call++;
      // round 1: 402 then 200; round 2: 402 then 400 terms-changed
      if (call === 2) {
        return new Response(
          JSON.stringify({
            data: {},
            receipt: { txHash: "aa11", network: "stellar:testnet", amountStroops: "500000" },
          }),
          {
            status: 200,
            headers: {
              "PAYMENT-RESPONSE": b64({ success: true, transaction: "aa11" }),
              "Content-Type": "application/json",
            },
          },
        );
      }
      if (call === 4) {
        return new Response(JSON.stringify({ error: "Payment terms changed since the 402 challenge" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return response402();
    });
    const { cfg } = makeCfg({ fetchImpl, session });

    const summary = await runAutonomous("http://t/x", cfg, { maxCalls: 5 });
    expect(summary.succeeded).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.lastError?.stage).toBe(4);
    expect(session.spentStroops).toBe(500_000n);
  });

  it("runs maxCalls successes when everything is healthy", async () => {
    let n = 0;
    const fetchImpl = vi.fn(async () => {
      n++;
      return n % 2 === 1
        ? response402()
        : new Response(
            JSON.stringify({
              data: {},
              receipt: { txHash: `tx${n}`, network: "stellar:testnet", amountStroops: "100000" },
            }),
            {
              status: 200,
              headers: {
                "PAYMENT-RESPONSE": b64({ success: true, transaction: `tx${n}` }),
                "Content-Type": "application/json",
              },
            },
          );
    });
    const { cfg, session } = makeCfg({ fetchImpl });
    const summary = await runAutonomous("http://t/x", cfg, { maxCalls: 3 });
    expect(summary).toEqual({ succeeded: 3, failed: 0 });
    expect(session.spentStroops).toBe(1_500_000n); // 3 × 500000 challenge amounts
  });
});
