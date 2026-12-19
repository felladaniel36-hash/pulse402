/**
 * client-runner.ts — instrumented 402 execution engine (the X-Ray data source).
 *
 * Two modes over the same primitives:
 *   - Manual:  inspectChallenge() → user approves → approveAndSettle()
 *   - Auto:    runAutonomous() — same policy checks, no pause
 *
 * Every step emits XRayEvent { stage: 1..4 } so the UI can stream a live
 * stepper: 1) 402 challenge  2) oracle quote + policy guard  3) SEP-43
 * auth signed  4) 200 + on-chain proof.
 *
 * All spend-policy checks run BEFORE createPayload() — a rejected challenge
 * never reaches the signer.
 */
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { evaluateChallenge, type SpendPolicy, type SpendSession } from "../guardrails/spend-policy";

export type XRayStage = 1 | 2 | 3 | 4;

export type XRayEvent = {
  stage: XRayStage;
  status: "ok" | "fail" | "info";
  title: string;
  detail?: Record<string, unknown>;
  at: number;
};

export type Challenge = {
  paymentRequired: PaymentRequired;
  requirements: PaymentRequirements;
  receivedAtMs: number;
  /** decoded402 body (quote metadata from the gateway) */
  quoteBody: Record<string, unknown> | null;
  url: string;
};

export type RunnerConfig = {
  policy: SpendPolicy;
  session: SpendSession;
  /** Injected signing step: PaymentRequired → signed PaymentPayload */
  createPayload: (paymentRequired: PaymentRequired) => Promise<PaymentPayload>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  emit?: (event: XRayEvent) => void;
};

export type InspectResult =
  | { ok: true; challenge: Challenge }
  | { ok: false; event: XRayEvent };

export type SettleResult =
  | {
      ok: true;
      receipt: {
        txHash: string;
        network: string;
        amountStroops: string;
        explorerUrl: string;
      };
      data: unknown;
    }
  | { ok: false; event: XRayEvent };

const b64encode = (obj: unknown): string => {
  const json = JSON.stringify(obj);
  if (typeof btoa === "function") {
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  }
  return Buffer.from(json, "utf8").toString("base64");
};

const b64decode = <T>(s: string): T => {
  if (typeof atob === "function") {
    const bin = atob(s);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  }
  return JSON.parse(Buffer.from(s, "base64").toString("utf8")) as T;
};

function emit(cfg: RunnerConfig, event: XRayEvent): void {
  cfg.emit?.(event);
}

function fail(
  cfg: RunnerConfig,
  stage: XRayStage,
  title: string,
  detail: Record<string, unknown>,
): { ok: false; event: XRayEvent } {
  const event: XRayEvent = { stage, status: "fail", title, detail, at: Date.now() };
  emit(cfg, event);
  return { ok: false, event };
}

/** Stage 1+2: fetch the 402, decode terms, run pre-signing policy checks. */
export async function inspectChallenge(url: string, cfg: RunnerConfig): Promise<InspectResult> {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const now = cfg.now ?? Date.now;
  const receivedAtMs = now();

  let res: Response;
  try {
    res = await fetchImpl(url);
  } catch (err) {
    return fail(cfg, 1, "Request failed", {
      url,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (res.status !== 402) {
    return fail(cfg, 1, "Expected 402 Payment Required", {
      url,
      status: res.status,
      hint: res.status === 200 ? "Already paid or unprotected endpoint" : "Unexpected status",
    });
  }

  const header = res.headers.get("PAYMENT-REQUIRED");
  if (!header) {
    return fail(cfg, 1, "Missing PAYMENT-REQUIRED header", { url, status: res.status });
  }

  let paymentRequired: PaymentRequired;
  try {
    paymentRequired = b64decode<PaymentRequired>(header);
  } catch (err) {
    return fail(cfg, 1, "Undecodable PAYMENT-REQUIRED header", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const requirements = paymentRequired.accepts?.[0];
  if (!requirements) {
    return fail(cfg, 1, "No payment options in challenge", { url });
  }

  let quoteBody: Record<string, unknown> | null = null;
  try {
    quoteBody = (await res.json()) as Record<string, unknown>;
  } catch {
    /* body optional */
  }

  emit(cfg, {
    stage: 1,
    status: "ok",
    title: "402 Payment Required",
    detail: {
      url,
      x402Version: paymentRequired.x402Version,
      resource: paymentRequired.resource?.url,
      network: requirements.network,
      scheme: requirements.scheme,
      amountStroops: requirements.amount,
      asset: requirements.asset,
      payTo: requirements.payTo,
      maxTimeoutSeconds: requirements.maxTimeoutSeconds,
      quote: quoteBody?.quote ?? null,
    },
    at: Date.now(),
  });

  const decision = evaluateChallenge(
    requirements,
    cfg.policy,
    cfg.session.spentStroops,
    { receivedAtMs },
    now(),
  );

  if (!decision.allowed) {
    return fail(cfg, 2, `Blocked by guardrail: ${decision.code}`, {
      code: decision.code,
      message: decision.message,
      amountStroops: requirements.amount,
      maxPerCallStroops: cfg.policy.maxPerCallStroops.toString(),
      sessionSpentStroops: cfg.session.spentStroops.toString(),
      sessionBudgetStroops: cfg.policy.sessionBudgetStroops.toString(),
    });
  }

  emit(cfg, {
    stage: 2,
    status: "ok",
    title: "Oracle quote & policy guard passed",
    detail: {
      amountStroops: decision.amountStroops.toString(),
      usdPrice: quoteBody?.quote && typeof quoteBody.quote === "object"
        ? (quoteBody.quote as Record<string, unknown>).priceUsd
        : null,
      sessionSpentStroops: cfg.session.spentStroops.toString(),
      sessionRemainingStroops: cfg.session
        .remaining(cfg.policy.sessionBudgetStroops)
        .toString(),
      checks: ["network", "asset-allowlist", "freshness", "per-call-cap", "session-budget"],
    },
    at: Date.now(),
  });

  return {
    ok: true,
    challenge: {
      paymentRequired,
      requirements,
      receivedAtMs,
      quoteBody,
      url,
    },
  };
}

/**
 * Build the payment payload, retrying a transient Error(Contract, #6)
 * ("account entry is missing"): the public testnet RPC can route
 * simulateTransaction to a replica that hasn't ingested a just-funded
 * account yet, while its read path (getLedgerEntries) already has it.
 * One testnet ledger ≈ 5s — wait one ledger and retry before failing.
 */
async function createPayloadWithRetry(
  cfg: RunnerConfig,
  paymentRequired: PaymentRequired,
): Promise<PaymentPayload> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await cfg.createPayload(paymentRequired);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const transient = msg.includes("Error(Contract, #6)");
      if (!transient || attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 5_500));
    }
  }
  throw lastErr;
}

/** Stage 3+4: re-check policy at approval time, sign, settle, confirm. */
export async function approveAndSettle(
  challenge: Challenge,
  cfg: RunnerConfig,
): Promise<SettleResult> {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const now = cfg.now ?? Date.now;

  // Re-evaluate at approval time (session may have filled since inspect)
  const decision = evaluateChallenge(
    challenge.requirements,
    cfg.policy,
    cfg.session.spentStroops,
    { receivedAtMs: challenge.receivedAtMs },
    now(),
  );
  if (!decision.allowed) {
    return fail(cfg, 2, `Blocked at approval: ${decision.code}`, {
      code: decision.code,
      message: decision.message,
      sessionSpentStroops: cfg.session.spentStroops.toString(),
    });
  }

  // Stage 3 — sign SEP-43 authorization entry (no private key leaves the signer)
  let payload: PaymentPayload;
  try {
    payload = await createPayloadWithRetry(cfg, challenge.paymentRequired);
  } catch (err) {
    return fail(cfg, 3, "Signing failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  emit(cfg, {
    stage: 3,
    status: "ok",
    title: "SEP-43 authorization entry signed",
    detail: {
      x402Version: payload.x402Version,
      acceptedAmount: payload.accepted?.amount,
      signerKind: Object.keys(payload.payload ?? {}),
      note: "facilitator rebuilds & broadcasts the transaction (fee sponsored)",
    },
    at: Date.now(),
  });

  // Retry with PAYMENT-SIGNATURE
  let res: Response;
  try {
    res = await fetchImpl(challenge.url, {
      headers: { "PAYMENT-SIGNATURE": b64encode(payload) },
    });
  } catch (err) {
    return fail(cfg, 4, "Settlement request failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (res.status === 400) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return fail(cfg, 4, String(body.error ?? "Request rejected"), {
      status: 400,
      detail: body.detail ?? body.message ?? null,
      action: body.action ?? null,
      termsChanged: String(body.error ?? "").includes("terms changed"),
    });
  }

  if (res.status !== 200) {
    const bodyText = await res.text().catch(() => "");
    return fail(cfg, 4, "Settlement unsuccessful", {
      status: res.status,
      body: bodyText.slice(0, 300),
    });
  }

  const settleHeader = res.headers.get("PAYMENT-RESPONSE");
  let settle: Record<string, unknown> | null = null;
  if (settleHeader) {
    try {
      settle = b64decode<Record<string, unknown>>(settleHeader);
    } catch {
      /* fall through */
    }
  }
  if (settle && settle.success === false) {
    return fail(cfg, 4, "Facilitator reported settle failure", {
      reason: settle.errorReason ?? null,
      transaction: settle.transaction ?? null,
    });
  }

  const body = (await res.json()) as {
    data: unknown;
    receipt?: { txHash?: string; network?: string; amountStroops?: string; explorerUrl?: string };
  };
  const txHash = body.receipt?.txHash ?? String(settle?.transaction ?? "");
  if (!txHash) {
    return fail(cfg, 4, "200 but no transaction hash in receipt/proof", {});
  }

  emit(cfg, {
    stage: 4,
    status: "ok",
    title: "200 OK + on-chain proof",
    detail: {
      status: 200,
      txHash,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
      network: body.receipt?.network ?? settle?.network ?? "stellar:testnet",
      amountStroops: body.receipt?.amountStroops ?? challenge.requirements.amount,
      dataPreview: JSON.stringify(body.data ?? null).slice(0, 200),
    },
    at: Date.now(),
  });

  // Record spend only AFTER confirmed settlement
  cfg.session.record(decision.amountStroops);

  return {
    ok: true,
    receipt: {
      txHash,
      network: body.receipt?.network ?? "stellar:testnet",
      amountStroops: body.receipt?.amountStroops ?? decision.amountStroops.toString(),
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    },
    data: body.data,
  };
}

/** Autonomous mode: same checks, no pause, stops at first failure or maxCalls. */
export async function runAutonomous(
  url: string,
  cfg: RunnerConfig,
  opts: { maxCalls: number },
): Promise<{ succeeded: number; failed: number; lastError?: XRayEvent }> {
  let succeeded = 0;
  for (let i = 0; i < opts.maxCalls; i++) {
    const inspected = await inspectChallenge(url, cfg);
    if (!inspected.ok) return { succeeded, failed: i - succeeded + 1, lastError: inspected.event };

    const settled = await approveAndSettle(inspected.challenge, cfg);
    if (!settled.ok) return { succeeded, failed: i - succeeded + 1, lastError: settled.event };

    succeeded++;
  }
  return { succeeded, failed: 0 };
}
