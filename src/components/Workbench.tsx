"use client";
/**
 * Workbench — left-pane controls + orchestration. Presentation layer only:
 * all protocol logic lives in src/lib (engine proven by tests + proof scripts).
 * Markup follows the taste-skill system: kit classes (assets/system.css), app CSS
 * (public/styles/app.css); every button text is unchanged (e2e-browser.ts relies on it).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import type { PaymentRequired } from "@x402/core/types";
import {
  approveAndSettle,
  inspectChallenge,
  runAutonomous,
  type Challenge,
  type RunnerConfig,
  type SettleResult,
  type XRayEvent,
} from "../lib/x402/client-runner";
import { SpendSession } from "../lib/guardrails/spend-policy";
import { defaultSeed, type Endpoint } from "../lib/registry";
import { loadBurner, type BurnerWallet } from "../lib/wallet/burner-wallet";
import WalletStatusBar from "./WalletStatusBar";
import ProtocolXRayFeed from "./ProtocolXRayFeed";

/** Well-known native-XLM Soroban Asset Contract (matches .env.example) */
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

/** Initial fallback list — replaced by GET /api/endpoints on mount */
const ENDPOINTS: Endpoint[] = defaultSeed("payTo-placeholder");

type Phase = "idle" | "inspecting" | "awaiting" | "settling" | "auto" | "done" | "error";

const toStroops = (xlm: string): bigint => {
  const n = Number(xlm);
  if (!Number.isFinite(n) || n <= 0) return 0n;
  return BigInt(Math.round(n * 1e7));
};

export default function Workbench() {
  const [wallet, setWallet] = useState<BurnerWallet | null>(null);
  const [balanceNonce, setBalanceNonce] = useState(0);
  const [endpointSlug, setEndpointSlug] = useState(ENDPOINTS[0].slug);
  const [maxPerCallXlm, setMaxPerCallXlm] = useState("0.10");
  const [sessionBudgetXlm, setSessionBudgetXlm] = useState("5.00");
  const [autoCalls, setAutoCalls] = useState("3");
  const [phase, setPhase] = useState<Phase>("idle");
  const [events, setEvents] = useState<XRayEvent[]>([]);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [result, setResult] = useState<SettleResult | null>(null);
  const [autoSummary, setAutoSummary] = useState<{ succeeded: number; failed: number; lastError?: XRayEvent } | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [sessionSpent, setSessionSpent] = useState(0n);

  // Creator Studio
  const [endpoints, setEndpoints] = useState<Endpoint[]>(ENDPOINTS);
  const [storage, setStorage] = useState<"memory" | "upstash" | null>(null);
  const [studioName, setStudioName] = useState("");
  const [studioSlug, setStudioSlug] = useState("");
  const [studioSlugTouched, setStudioSlugTouched] = useState(false);
  const [studioPrice, setStudioPrice] = useState("0.03");
  const [studioPreset, setStudioPreset] = useState<"fx-snapshot" | "code-audit" | "market-brief">("market-brief");
  const [studioPayTo, setStudioPayTo] = useState("");
  const [studioErr, setStudioErr] = useState<string | null>(null);
  const [snippets, setSnippets] = useState<{ slug: string; curl: string; ts: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const sessionRef = useRef<SpendSession>(new SpendSession());

  // hydrate burner wallet client-side only (sessionStorage) + load registry
  useEffect(() => {
    // tell the head-line bootstrap that React has hydrated; only now may the kit scripts run
    window.dispatchEvent(new CustomEvent("p402:hydrated"));
    setWallet(loadBurner());
    void (async () => {
      try {
        const res = await fetch("/api/endpoints");
        if (!res.ok) return;
        const data = (await res.json()) as { endpoints: Endpoint[]; storage: "memory" | "upstash" };
        setEndpoints(data.endpoints);
        setStorage(data.storage);
      } catch {
        /* keep seed fallback */
      }
      })();
  }, []);

  // the wallet pill rides the top bar: portal it into the nav's action slot
  // (nav lives in page.tsx; the wallet state lives here).
  const [navSlot, setNavSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setNavSlot(document.getElementById("nav-wallet"));
  }, []);

  // the sticky label row publishes its height so the X-Ray panel can park
  // exactly below it (both stick at the same scroll window).
  useEffect(() => {
    const head = document.querySelector<HTMLElement>(".workbench-head");
    if (!head) return;
    const publish = () =>
      head.closest<HTMLElement>(".wrap")?.style.setProperty("--wb-head-h", `${head.offsetHeight}px`);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(head);
    return () => ro.disconnect();
  }, []);

  // The X-Ray ground: system.js bakes non-hero grounds to a still picture, but data-fx-live
  // keeps this one mounted near the screen (the kit pauses it on mount). Run its loop while it
  // is shown and give it the kit's pause button; a phone and prefers-reduced-motion keep the
  // still picture (the kit's own rule).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(max-width: 639px)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = document.querySelector<HTMLElement>('.xray-frame [data-fx="gradient-mesh"]');
    if (!el) return;
    type FxApi = { baked?: boolean; resume(): void };
    let disposed = false;
    let lastApi: FxApi | null = null;
    let removePause: (() => void) | undefined;
    const kick = () => {
      if (disposed || !el.isConnected) return;
      const api = (el as unknown as { __fx?: FxApi }).__fx;
      if (!api || api.baked || api === lastApi) return;
      lastApi = api;
      // resume a frame after the mount lands, so it follows the kit's own pause()
      requestAnimationFrame(() => {
        if (disposed || (el as unknown as { __fx?: unknown }).__fx !== api) return;
        api.resume();
        const uiUrl = "/assets/ui/ui.js";
        void import(/* webpackIgnore: true */ uiUrl)
          .then((mod: { default?: { pausable?: (box: Element, ctl: unknown) => () => void } }) => {
            const pausable = mod.default?.pausable;
            if (disposed || !pausable) return;
            removePause?.();
            removePause = pausable(el.closest(".frame") ?? el, api);
          })
          .catch(() => {
            /* the loop still runs; only the pause button is skipped */
          });
      });
    };
    const mo = new MutationObserver(kick);
    mo.observe(el, { attributes: true, attributeFilter: ["data-fx-mounted"] });
    kick();
    return () => {
      disposed = true;
      mo.disconnect();
      removePause?.();
    };
  }, []);

  useEffect(() => {
    if (wallet && !studioPayTo) setStudioPayTo(wallet.publicKey);
  }, [wallet, studioPayTo]);

  const busy = phase === "inspecting" || phase === "settling" || phase === "auto";
  const url = `/api/gateway/${endpointSlug}`;
  const endpoint = endpoints.find((e) => e.slug === endpointSlug) ?? endpoints[0];

  const buildCfg = useCallback(
    (): RunnerConfig => ({
      policy: {
        maxPerCallStroops: toStroops(maxPerCallXlm),
        sessionBudgetStroops: toStroops(sessionBudgetXlm),
        allowedNetwork: "stellar:testnet",
        allowedAssets: [XLM_SAC],
      },
      session: sessionRef.current,
      createPayload: async (pr: PaymentRequired) => {
        if (!wallet) throw new Error("Create a sandbox wallet first (top right)");
        const scheme = new ExactStellarScheme(createEd25519Signer(wallet.secret, "stellar:testnet"));
        const { x402Version, payload } = await scheme.createPaymentPayload(pr.x402Version, pr.accepts[0]);
        return { x402Version, accepted: pr.accepts[0], payload };
      },
      emit: (e) => setEvents((prev) => [...prev, e]),
    }),
    [maxPerCallXlm, sessionBudgetXlm, wallet],
  );

  const syncSpent = () => setSessionSpent(sessionRef.current.spentStroops);
  const freshRun = () => {
    setEvents([]);
    setResult(null);
    setAutoSummary(null);
    setLastError(null);
    setChallenge(null);
  };

  const doInspect = async () => {
    if (busy) return;
    freshRun();
    setPhase("inspecting");
    try {
      const res = await inspectChallenge(url, buildCfg());
      if (res.ok) {
        setChallenge(res.challenge);
        setPhase("awaiting");
      } else {
        setLastError(`${res.event.title}${res.event.detail?.message ? ` — ${res.event.detail.message}` : ""}`);
        setPhase("error");
      }
    } catch (err) {
      setLastError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    }
    syncSpent();
  };

  const doApprove = async () => {
    if (busy || !challenge) return;
    setPhase("settling");
    try {
      const res = await approveAndSettle(challenge, buildCfg());
      setResult(res);
      setChallenge(null);
      if (res.ok) {
        setPhase("done");
        setBalanceNonce((n) => n + 1);
      } else {
        setLastError(`${res.event.title}${res.event.detail?.message ? ` — ${res.event.detail.message}` : ""}`);
        setPhase("error");
      }
    } catch (err) {
      setLastError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    }
    syncSpent();
  };

  const doAuto = async () => {
    if (busy || !wallet) return;
    freshRun();
    setPhase("auto");
    try {
      const summary = await runAutonomous(url, buildCfg(), {
        maxCalls: Math.max(1, Math.min(10, Number(autoCalls) || 1)),
      });
      setAutoSummary(summary);
      setPhase(summary.failed > 0 ? "error" : "done");
      if (summary.failed > 0 && summary.lastError) {
        setLastError(summary.lastError.title);
      }
    } catch (err) {
      setLastError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    }
    syncSpent();
    setBalanceNonce((n) => n + 1);
  };

  const resetSession = () => {
    sessionRef.current.reset();
    syncSpent();
    freshRun();
    setPhase("idle");
  };

  const slugify = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);

  const createEndpoint = async () => {
    setStudioErr(null);
    setSnippets(null);
    const slug = studioSlug || slugify(studioName);
    const res = await fetch("/api/endpoints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug,
        name: studioName,
        priceUsd: Number(studioPrice),
        payTo: studioPayTo,
        payloadPreset: studioPreset,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      issues?: Array<{ path: string; message: string }>;
      endpoint?: Endpoint;
      storage?: "memory" | "upstash";
    };
    if (!res.ok || !data.endpoint) {
      const issues = data.issues?.map((i) => `${i.path}: ${i.message}`).join("; ");
      setStudioErr(`${data.error ?? `HTTP ${res.status}`}${issues ? ` — ${issues}` : ""}`);
      return;
    }
    const origin = window.location.origin;
    const created = data.endpoint;
    setEndpoints((prev) => [...prev.filter((e) => e.slug !== created.slug), created]);
    setEndpointSlug(created.slug);
    if (data.storage) setStorage(data.storage);
    setSnippets({
      slug: created.slug,
      curl: `curl -i ${origin}/api/gateway/${created.slug}`,
      ts: `import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";\nimport { createEd25519Signer } from "@x402/stellar";\nimport { ExactStellarScheme } from "@x402/stellar/exact/client";\n\nconst payFetch = wrapFetchWithPaymentFromConfig(fetch, {\n  schemes: [{\n    network: "stellar:testnet",\n    client: new ExactStellarScheme(\n      createEd25519Signer(process.env.STELLAR_SECRET!, "stellar:testnet"),\n    ),\n  }],\n});\n\nconst res = await payFetch("${origin}/api/gateway/${created.slug}");\nconsole.log(res.status, await res.json()); // 200 + data + receipt.txHash`,
    });
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard unavailable — user can select manually */
    }
  };

  const budget = toStroops(sessionBudgetXlm);
  const spentPct = sessionRef.current.percentSpent(budget);
  const stage2 = [...events].reverse().find((e) => e.stage === 2);
  const policyPassed = stage2?.status === "ok";

  return (
    <>
      {/* ── Hero: the first screen, one entrance via the motion layer (kit model:
          section.hero > .wrap > .hero-text + .hero-strip) ── */}
      <section className="hero app-hero" data-enter>
        <div className="wrap">
          <div className="hero-text">
            <div className="app-hero__bar">
              <div className="app-hero__id">
                <h1>Pulse402: the x402 workbench</h1>
                <span className="pill pill--live">Stellar testnet · live</span>
              </div>
              <a className="btn btn--primary" href="#workbench">
                Open the workbench
              </a>
            </div>
            <p className="app-hero__lead">
              Wrap any endpoint in an HTTP 402 paywall priced in <strong>USD</strong>, settled in XLM
              at the live Reflector rate, with spend guardrails enforced <em>before</em> you sign.
            </p>
            <img
              className="hero__media hero-mock"
              src="/media/hero-mock.png"
              alt="The Protocol X-Ray panel: four staged checks shown before a payment is signed"
              width={1256}
              height={420}
            />
          </div>
          <div className="hero-strip">
            <div className="hero-facts">
              <div><b>48</b><span>automated tests</span></div>
              <div><b>4</b><span>Protocol X-Ray stages</span></div>
              <div><b>900s</b><span>oracle freshness gate</span></div>
            </div>
          </div>
        </div>
      </section>

      {/* ── The workbench: one section, one .wrap, the kit's 12-column grid
          (controls span-5, X-Ray span-6 start-7 → the kit's split pair) ── */}
      <section className="section workbench-s" id="workbench">
        <div className="wrap">
          {/* the two column labels on one line; ≥1024 they stick together
              above their columns until the section's content is spent */}
          <div className="grid workbench-head">
            <h2 className="section-title span-5">Workbench</h2>
            <h3 className="section-title wb-xray span-6 start-7">Protocol X-Ray</h3>
          </div>
          <div className="grid workbench">
        {/* ── LEFT: controls ───────────────────────────────────── */}
        <div className="controls span-5" role="group" aria-label="Workbench controls">
          <div className="card">
            <label className="label" htmlFor="endpoint-select">Paywalled endpoint</label>
            <select
              className="input"
              id="endpoint-select"
              value={endpointSlug}
              onChange={(e) => setEndpointSlug(e.target.value)}
              disabled={busy}
            >
              {endpoints.map((e) => (
                <option key={e.slug} value={e.slug}>
                  {e.name} — ${e.priceUsd}/call
                </option>
              ))}
            </select>
            <div className="url-line">GET {url}</div>
          </div>

          <div className="card">
            <div className="card-title">
              Spend Guardrails <span className="muted">(checked pre-signing)</span>
            </div>
            <div className="g2 mt-3">
              <label className="field">
                <span>Max per call (XLM)</span>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  value={maxPerCallXlm}
                  onChange={(e) => setMaxPerCallXlm(e.target.value)}
                  disabled={busy}
                />
              </label>
              <label className="field">
                <span>Session budget (XLM)</span>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.5"
                  value={sessionBudgetXlm}
                  onChange={(e) => setSessionBudgetXlm(e.target.value)}
                  disabled={busy}
                />
              </label>
            </div>
            <div className="mt-4">
              <div className="meter-head">
                <span>
                  session spent: <b>{Number(sessionSpent) / 1e7} XLM</b>
                </span>
                <span>{spentPct.toFixed(1)}%</span>
              </div>
              <div className="meter">
                <div
                  className={"meter__fill" + (spentPct >= 90 ? " is-high" : "")}
                  style={{ width: `${spentPct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="btn-row">
              <button className="btn btn--primary" onClick={doInspect} disabled={busy || phase === "awaiting"}>
                1 · Inspect challenge
              </button>
              <button
                className="btn btn--secondary"
                onClick={doApprove}
                disabled={busy || phase !== "awaiting" || !challenge || !wallet || !policyPassed}
                title={!wallet ? "Create a sandbox wallet first" : !policyPassed ? "Inspect first / policy must pass" : ""}
              >
                2 · Approve &amp; Settle
              </button>
            </div>
            <div className="btn-row mt-3">
              <button className="btn btn--secondary" onClick={doAuto} disabled={busy || !wallet}>
                ▶ Auto-pay run
              </button>
              <input
                className="input input-xs"
                id="auto-calls"
                type="number"
                min="1"
                max="10"
                value={autoCalls}
                onChange={(e) => setAutoCalls(e.target.value)}
                disabled={busy}
                title="Number of paid calls"
                aria-label="Auto-pay call count"
              />
              <label className="muted" htmlFor="auto-calls" style={{ fontSize: 12 }}>calls</label>
              <button
                className="btn btn--secondary btn--sm btn-row-end"
                onClick={resetSession}
                disabled={busy}
              >
                Reset session
              </button>
            </div>
            {!wallet && (
              <div className="hint">
                Create a sandbox wallet (top right) before approving. The key stays in this tab only.
              </div>
            )}
          </div>

          {/* ── Creator Studio ─────────────────────────────────── */}
          <details className="card studio">
            <summary>Creator Studio (+)</summary>

            {storage === "memory" && (
              <div className="notice notice--warn mt-3">
                ⚠ Ephemeral mode: custom endpoints persist only for the active process/session unless
                Upstash Redis env vars are set; pre-seeded demo endpoints always work.
              </div>
            )}
            {storage === "upstash" && (
              <div className="notice notice--ok mt-3">
                ✓ Upstash Redis configured: custom endpoints persist across restarts.
              </div>
            )}

            <div className="studio-body mt-3">
              <label className="field">
                <span>Endpoint name</span>
                <input
                  className="input"
                  id="studio-name"
                  placeholder="e.g. Premium Weather API"
                  value={studioName}
                  onChange={(e) => {
                    setStudioName(e.target.value);
                    if (!studioSlugTouched) setStudioSlug(slugify(e.target.value));
                  }}
                />
              </label>
              <div className="g-slug">
                <label className="field">
                  <span>Slug</span>
                  <input
                    className="input input-mono"
                    id="studio-slug"
                    placeholder="slug-url-safe"
                    value={studioSlug}
                    onChange={(e) => {
                      setStudioSlug(e.target.value);
                      setStudioSlugTouched(true);
                    }}
                  />
                </label>
                <label className="field">
                  <span>Price (USD)</span>
                  <input
                    className="input"
                    id="studio-price"
                    type="number"
                    min="0.001"
                    step="0.01"
                    title="USD price per call"
                    value={studioPrice}
                    onChange={(e) => setStudioPrice(e.target.value)}
                  />
                </label>
              </div>
              <div className="g2">
                <label className="field">
                  <span>Payload preset</span>
                  <select
                    className="input"
                    id="studio-preset"
                    value={studioPreset}
                    onChange={(e) => setStudioPreset(e.target.value as typeof studioPreset)}
                  >
                    <option value="market-brief">market-brief</option>
                    <option value="code-audit">code-audit</option>
                    <option value="fx-snapshot">fx-snapshot (live oracle)</option>
                  </select>
                </label>
                <label className="field">
                  <span>payTo address</span>
                  <input
                    className="input input-mono"
                    id="studio-payto"
                    placeholder="G… address"
                    value={studioPayTo}
                    onChange={(e) => setStudioPayTo(e.target.value)}
                  />
                </label>
              </div>
              <button
                className="btn btn--secondary"
                onClick={createEndpoint}
                disabled={busy || !studioName || !studioPayTo}
              >
                Generate x402 endpoint
              </button>
              {studioErr && <div className="notice notice--err">{studioErr}</div>}
            </div>

            {snippets && (
              <div className="studio-snippets mt-4">
                <div className="notice notice--ok">
                  ✓ /api/gateway/{snippets.slug} is live — selected in the picker
                </div>
                {(
                  [
                    ["curl", snippets.curl],
                    ["typescript", snippets.ts],
                  ] as const
                ).map(([key, text]) => (
                  <div key={key} className="mt-3">
                    <div className="snippet-head">
                      <span>{key}</span>
                      <button className={"copy-btn" + (copied === key ? " is-done" : "")} onClick={() => copyText(key, text)}>
                        {copied === key ? "copied ✓" : "copy"}
                      </button>
                    </div>
                    <pre>{text}</pre>
                  </div>
                ))}
              </div>
            )}
          </details>

          {/* Manual preview of decoded invoice */}
          {phase === "awaiting" && challenge && (
            <div className="card card--invoice">
              <div className="result-title" style={{ color: "#7dd3fc" }}>
                Decoded invoice: review before signing
              </div>
              <table className="invoice mt-2">
                <tbody>
                  <tr>
                    <td>Price</td>
                    <td>
                      ${endpoint.priceUsd} →{" "}
                      <strong>{Number(challenge.requirements.amount) / 1e7} XLM</strong>
                      {" "}({challenge.requirements.amount} stroops)
                    </td>
                  </tr>
                  <tr>
                    <td>Oracle rate</td>
                    <td>
                      $
                      {String(
                        (challenge.quoteBody?.quote as Record<string, unknown> | undefined)?.priceUsd ??
                          "?",
                      )}{" "}
                      / XLM
                    </td>
                  </tr>
                  <tr>
                    <td>Pay to</td>
                    <td>
                      {challenge.requirements.payTo.slice(0, 8)}…{challenge.requirements.payTo.slice(-6)}
                    </td>
                  </tr>
                  <tr>
                    <td>Expires</td>
                    <td>{challenge.requirements.maxTimeoutSeconds}s (≈12 ledgers)</td>
                  </tr>
                  <tr>
                    <td>Policy</td>
                    <td className={policyPassed ? "ok" : "bad"}>
                      {policyPassed ? "✓ all checks passed" : "✗ blocked — see X-Ray stage 2"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* Results */}
          {result?.ok && (
            <div className="card card--ok">
              <div className="result-title">✓ Settled on-chain</div>
              <a className="tx-link" href={result.receipt.explorerUrl} target="_blank" rel="noreferrer">
                {result.receipt.txHash}
              </a>
              <div className="meta-line">
                paid {Number(result.receipt.amountStroops) / 1e7} XLM
              </div>
              <pre>{JSON.stringify(result.data, null, 1)}</pre>
            </div>
          )}

          {autoSummary && (
            <div className={"card " + (autoSummary.failed === 0 ? "card--ok" : "card--fail")}>
              <div className="result-title" style={autoSummary.failed === 0 ? undefined : { color: "#f87171" }}>
                Auto-run: {autoSummary.succeeded} settled, {autoSummary.failed} failed
              </div>
              {autoSummary.lastError && (
                <div className="meta-line" style={{ color: "#fbbf24" }}>
                  stopped: {autoSummary.lastError.title}
                </div>
              )}
            </div>
          )}

          {lastError && <div className="notice notice--err">{lastError}</div>}
        </div>

        {/* ── RIGHT: X-Ray ─────────────────────────────────────── */}
        <div className="xray span-6 start-7" role="group" aria-label="Protocol X-Ray">
          <div className="xray__head">
            <div className="xray__title">Protocol X-Ray</div>
            <span className="xray__status">
              {busy ? "streaming…" : phase === "idle" ? "idle" : `${events.length} events`}
            </span>
          </div>
          <div className="frame xray-frame" data-visual>
            <div data-fx="gradient-mesh" data-fx-live data-fx-seed="42" aria-hidden="true" />
            <div className="xray-frame__body">
              <ProtocolXRayFeed events={events} busy={busy} />
            </div>
          </div>
        </div>
          </div>
        </div>
      </section>

      {navSlot &&
        createPortal(
          <WalletStatusBar
            wallet={wallet}
            onWallet={setWallet}
            onClear={() => setWallet(null)}
            refreshNonce={balanceNonce}
          />,
          navSlot,
        )}
    </>
  );
}
