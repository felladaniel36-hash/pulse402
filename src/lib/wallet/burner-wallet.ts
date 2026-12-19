/**
 * burner-wallet.ts — session-scoped sandbox wallet for judges & demo users.
 *
 * Keys live in sessionStorage ONLY (cleared when the tab closes) and are
 * TESTNET ONLY. The UI must label this clearly. Varial extension connect is
 * a later, preferred path for real users.
 */
import { Keypair, xdr } from "@stellar/stellar-sdk";

const TESTNET_RPC = "https://soroban-testnet.stellar.org";

/** Ledger key for an account, for RPC getLedgerEntries probes. */
function accountLedgerKey(publicKey: string): string {
  const kp = Keypair.fromPublicKey(publicKey);
  return xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: kp.xdrAccountId() })).toXDR("base64");
}

/**
 * Poll Soroban RPC until it can see the account. friendbot's HTTP 200 only
 * means the funding tx was submitted — if we simulate a payment before RPC
 * ingests the new account, the native SAC fails with
 * Error(Contract, #6) "account entry is missing".
 */
async function waitForAccountOnRpc(
  publicKey: string,
  timeoutMs = 20_000,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const key = accountLedgerKey(publicKey);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetchImpl(TESTNET_RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [key] } }),
      });
      const j = (await res.json()) as { result?: { entries?: unknown[] } };
      if (Array.isArray(j.result?.entries) && j.result.entries.length > 0) return true;
    } catch {
      /* transient — keep polling */
    }
    await new Promise((r) => setTimeout(r, 1_200));
  }
  return false;
}

const STORAGE_KEY = "pulse402.burner.v1";

export type BurnerWallet = {
  publicKey: string;
  secret: string;
  createdAt: number;
};

function storage(): Storage | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function loadBurner(): BurnerWallet | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BurnerWallet;
    return parsed.publicKey && parsed.secret ? parsed : null;
  } catch {
    return null;
  }
}

/** Generate + persist a fresh Ed25519 keypair (testnet sandbox only). */
export function createBurner(): BurnerWallet {
  const kp = Keypair.random();
  const wallet: BurnerWallet = { publicKey: kp.publicKey(), secret: kp.secret(), createdAt: Date.now() };
  storage()?.setItem(STORAGE_KEY, JSON.stringify(wallet));
  return wallet;
}

/** Load existing or create new. */
export function ensureBurner(): BurnerWallet {
  return loadBurner() ?? createBurner();
}

export function clearBurner(): void {
  storage()?.removeItem(STORAGE_KEY);
}

/**1-click Testnet funding via Friendbot. Idempotent-ish (400 if already funded). */
export async function fundViaFriendbot(
  publicKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  // Friendbot throttles back-to-back funding from the same IP and can also
  // simply not answer under load — a hang must not leave the button on
  // "Funding…" forever, and every throttle shape gets the same retry hint.
  let res: Response;
  try {
    res = await fetchImpl(`https://friendbot.stellar.org/?addr=${publicKey}`, {
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return {
      ok: false,
      message: "Testnet Friendbot did not answer — it throttles back-to-back funding; wait ~15s and tap Fund again",
    };
  }
  const text = res.ok ? "" : await res.text();
  const accepted =
    res.ok || (res.status === 400 && text.toLowerCase().includes("already"));
  if (!accepted) {
    if (res.status === 429 || res.status === 403 || res.status === 503)
      return { ok: false, message: "Testnet Friendbot is throttling funding right now — wait ~15s and retry" };
    return { ok: false, message: `Friendbot error ${res.status}: ${text.slice(0, 120)}` };
  }
  // friendbot 200 = tx submitted; wait until the RPC the simulator uses
  // actually has the account, otherwise the first payment fails with
  // Error(Contract, #6) "account entry is missing"
  const t0 = Date.now();
  console.log("[fund] friendbot accepted — waiting for RPC visibility…");
  const visible = await waitForAccountOnRpc(publicKey, 20_000, fetchImpl);
  console.log(`[fund] visibility=${visible} after ${Date.now() - t0}ms`);
  if (!visible) {
    return {
      ok: false,
      message: "Friendbot accepted the account but the network hasn't shown it yet — wait a few seconds and tap Fund again",
    };
  }
  return { ok: true, message: res.ok ? "Funded with 10,000 testnet XLM" : "Account already funded" };
}

/** Live native-XLM balance from Horizon Testnet (CORS-open). */
export async function fetchNativeBalance(
  publicKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ balanceXlm: number | null; error?: string }> {
  try {
    const res = await fetchImpl(`https://horizon-testnet.stellar.org/accounts/${publicKey}`);
    if (res.status === 404) return { balanceXlm: 0 }; // not yet created
    if (!res.ok) return { balanceXlm: null, error: `Horizon ${res.status}` };
    const json = (await res.json()) as { balances: Array<{ balance: string; asset_type: string }> };
    const native = json.balances.find((b) => b.asset_type === "native");
    return { balanceXlm: native ? Number(native.balance) : 0 };
  } catch (err) {
    return { balanceXlm: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export function explorerAccountUrl(publicKey: string): string {
  return `https://stellar.expert/explorer/testnet/account/${publicKey}`;
}
