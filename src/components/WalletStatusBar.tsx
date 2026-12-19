"use client";
/**
 * WalletStatusBar — burner wallet pill: create, fund, balance, clear.
 * Keys are session-scoped (sessionStorage) — the UI says so explicitly.
 * Presentation: kit classes (assets/system.css) + app.css (.wallet-pill).
 */
import { useCallback, useEffect, useState } from "react";
import {
  clearBurner,
  ensureBurner,
  explorerAccountUrl,
  fetchNativeBalance,
  fundViaFriendbot,
  type BurnerWallet,
} from "../lib/wallet/burner-wallet";

type Props = {
  wallet: BurnerWallet | null;
  onWallet: (w: BurnerWallet) => void;
  onClear: () => void;
  /** bump after a settlement to refresh the balance display */
  refreshNonce?: number;
};

const short = (g: string) => `${g.slice(0, 4)}…${g.slice(-4)}`;

export default function WalletStatusBar({ wallet, onWallet, onClear, refreshNonce = 0 }: Props) {
  const [balance, setBalance] = useState<number | null>(null);
  const [balanceErr, setBalanceErr] = useState<string | null>(null);
  const [fundMsg, setFundMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!wallet) return;
    const r = await fetchNativeBalance(wallet.publicKey);
    setBalance(r.balanceXlm);
    setBalanceErr(r.error ?? null);
  }, [wallet]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshNonce]);

  const fund = async () => {
    if (!wallet || busy) return;
    setBusy(true);
    setFundMsg(null);
    try {
      const r = await fundViaFriendbot(wallet.publicKey);
      setFundMsg(r.message);
      if (r.ok) await refresh();
    } catch {
      setFundMsg("Funding hit a network error — wait a moment and tap Fund again");
    } finally {
      setBusy(false);
    }
  };

  if (!wallet) {
    return (
      <span className="wallet-pill">
        <span className="wallet-dot wallet-dot--off">●</span>
        <span className="muted">no wallet</span>
        <button className="btn btn--primary btn--sm" onClick={() => onWallet(ensureBurner())}>
          Create sandbox wallet
        </button>
      </span>
    );
  }

  return (
    <span className="wallet-pill" title="Testnet sandbox key stored in sessionStorage, cleared when this tab closes">
      <span className="wallet-dot wallet-dot--on">●</span>
      <a
        className="wallet-addr"
        href={explorerAccountUrl(wallet.publicKey)}
        target="_blank"
        rel="noreferrer"
      >
        {short(wallet.publicKey)}
      </a>
      <span className="wallet-balance">
        {balance === null ? (balanceErr ? "—" : "…") : `${balance.toLocaleString()} XLM`}
      </span>
      <button className="btn btn--primary btn--sm" onClick={fund} disabled={busy}>
        {busy ? "Funding…" : "+ Fund"}
      </button>
      <button
        className="btn btn--secondary btn--sm wallet-clear"
        onClick={() => {
          clearBurner();
          onClear();
        }}
        title="Forget this sandbox key"
      >
        ✕
      </button>
      {fundMsg && <span className="wallet-msg">{fundMsg}</span>}
      <span className="wallet-note">session-only key</span>
    </span>
  );
}
