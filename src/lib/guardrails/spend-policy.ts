/**
 * spend-policy.ts — pre-signing spend guardrails.
 *
 * Every check runs BEFORE any SEP-43 authorization entry is signed, so a
 * rejected challenge never touches the wallet. This is client-side policy
 * (an agent operator's guardrail), not an on-chain limit — documented as such.
 *
 * Check order: malformed → network → asset allowlist → challenge expiry
 *              → per-call cap → cumulative session budget.
 */
import type { PaymentRequirements } from "@x402/core/types";

export type PolicyRejectCode =
  | "MALFORMED_CHALLENGE"
  | "WRONG_SCHEME"
  | "WRONG_NETWORK"
  | "ASSET_NOT_ALLOWED"
  | "CHALLENGE_EXPIRED"
  | "PER_CALL_CAP"
  | "SESSION_BUDGET";

export type PolicyDecision =
  | { allowed: true; amountStroops: bigint }
  | { allowed: false; code: PolicyRejectCode; message: string };

export type SpendPolicy = {
  /** Hard cap for a single call, in stroops */
  maxPerCallStroops: bigint;
  /** Cumulative budget for the session, in stroops */
  sessionBudgetStroops: bigint;
  /** CAIP-2 network the challenge must target, e.g. "stellar:testnet" */
  allowedNetwork: string;
  /** Token contract addresses allowed as payment asset (native XLM SAC) */
  allowedAssets: string[];
};

export type ChallengeMeta = {
  /** When OUR client received the 402 (ms epoch) */
  receivedAtMs: number;
};

export function evaluateChallenge(
  requirements: PaymentRequirements | undefined | null,
  policy: SpendPolicy,
  sessionSpentStroops: bigint,
  meta: ChallengeMeta,
  nowMs: number,
): PolicyDecision {
  if (!requirements || typeof requirements !== "object") {
    return reject("MALFORMED_CHALLENGE", "Missing payment requirements");
  }
  if (requirements.scheme !== "exact") {
    return reject("WRONG_SCHEME", `Unsupported scheme '${requirements.scheme}'`);
  }
  if (requirements.network !== policy.allowedNetwork) {
    return reject(
      "WRONG_NETWORK",
      `Challenge targets '${requirements.network}', policy allows '${policy.allowedNetwork}'`,
    );
  }
  if (!policy.allowedAssets.includes(requirements.asset)) {
    return reject(
      "ASSET_NOT_ALLOWED",
      `Asset ${requirements.asset} is not in the allowlist`,
    );
  }

  // Challenge expiry: our own receipt time vs the challenge's stated timeout
  const timeoutMs = (requirements.maxTimeoutSeconds ?? 0) * 1000;
  const ageMs = nowMs - meta.receivedAtMs;
  if (timeoutMs <= 0 || ageMs > timeoutMs) {
    return reject(
      "CHALLENGE_EXPIRED",
      `Challenge is ${Math.round(ageMs / 1000)}s old (timeout ${requirements.maxTimeoutSeconds}s) — refresh before signing`,
    );
  }

  let amount: bigint;
  try {
    amount = BigInt(requirements.amount);
  } catch {
    return reject("MALFORMED_CHALLENGE", `Non-integer amount '${requirements.amount}'`);
  }
  if (amount <= 0n) {
    return reject("MALFORMED_CHALLENGE", `Non-positive amount ${amount}`);
  }

  if (amount > policy.maxPerCallStroops) {
    return reject(
      "PER_CALL_CAP",
      `Endpoint asks ${amount} stroops, per-call cap is ${policy.maxPerCallStroops}`,
    );
  }

  const projected = sessionSpentStroops + amount;
  if (projected > policy.sessionBudgetStroops) {
    return reject(
      "SESSION_BUDGET",
      `Would spend ${projected} stroops of ${policy.sessionBudgetStroops} session budget (${sessionSpentStroops} already spent)`,
    );
  }

  return { allowed: true, amountStroops: amount };
}

function reject(code: PolicyRejectCode, message: string): PolicyDecision {
  return { allowed: false, code, message };
}

/** Tracks cumulative session spend. Record ONLY after a successful settle. */
export class SpendSession {
  #spent = 0n;

  get spentStroops(): bigint {
    return this.#spent;
  }

  record(amountStroops: bigint): void {
    if (amountStroops <= 0n) throw new Error("record() needs a positive amount");
    this.#spent += amountStroops;
  }

  remaining(budgetStroops: bigint): bigint {
    const left = budgetStroops - this.#spent;
    return left > 0n ? left : 0n;
  }

  /** UI helper: whole-number percent spent (clamped 0–100) */
  percentSpent(budgetStroops: bigint): number {
    if (budgetStroops <= 0n) return 100;
    const pct = Number((this.#spent * 10000n) / budgetStroops) / 100;
    return Math.min(100, Math.max(0, pct));
  }

  reset(): void {
    this.#spent = 0n;
  }
}
