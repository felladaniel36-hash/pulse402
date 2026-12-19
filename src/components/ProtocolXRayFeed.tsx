"use client";
/**
 * ProtocolXRayFeed — 4-stage stepper driven purely by XRayEvent[] from the
 * client runner (emit). Presentation only; no protocol logic lives here.
 */
import type { XRayEvent } from "../lib/x402/client-runner";

const STAGES: Array<{ n: 1 | 2 | 3 | 4; name: string }> = [
  { n: 1, name: "402 Challenge" },
  { n: 2, name: "Oracle Quote & Policy Guard" },
  { n: 3, name: "SEP-43 Auth Signed" },
  { n: 4, name: "200 Settled + On-Chain Proof" },
];

type Props = {
  events: XRayEvent[];
  busy: boolean;
};

const card = (accent: string): React.CSSProperties => ({
  background: "#12161f",
  border: `1px solid ${accent}`,
  borderRadius: 10,
  padding: "12px 14px",
  marginBottom: 10,
});

const dot = (color: string, iconColor?: string): React.CSSProperties => {
  const base: React.CSSProperties = {
    width: 26,
    height: 26,
    borderRadius: "50%",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 13,
    fontWeight: 700,
    flexShrink: 0,
  };
  // the ring carries the status colour; the glyph inside stays readable (4.5:1)
  return { ...base, background: "#0b0e14", border: `2px solid ${color}`, color: iconColor ?? color };
};

const mono: React.CSSProperties = {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 12,
  color: "#9fb0c8",
  whiteSpace: "pre-wrap",
  wordBreak: "break-all",
  margin: "6px 0 0",
};

function stageDetail(ev: XRayEvent): React.ReactNode {
  if (!ev.detail) return null;
  const d = ev.detail;

  if (ev.stage === 4 && ev.status === "ok" && typeof d.explorerUrl === "string") {
    return (
      <div>
        <a
          href={d.explorerUrl}
          target="_blank"
          rel="noreferrer"
          style={{ color: "#4ade80", fontSize: 13, fontFamily: "inherit" }}
        >
          ↗ {String(d.txHash ?? "").slice(0, 24)}… — verify on Stellar Expert
        </a>
        <div style={{ ...mono, color: "#8b93a7" }}>
          {String(d.amountStroops ?? "")} stroops · {String(d.network ?? "")}
        </div>
        {typeof d.dataPreview === "string" && (
          <div style={{ ...mono, color: "#7dd3fc" }}>{d.dataPreview}</div>
        )}
      </div>
    );
  }

  if (ev.status === "fail") {
    return (
      <div>
        <div style={{ ...mono, color: "#f87171" }}>{String(d.message ?? d.error ?? "")}</div>
        {d.code != null && (
          <div style={{ ...mono, color: "#fbbf24" }}>
            code: {String(d.code)}
            {typeof d.action === "string" ? ` — ${d.action}` : ""}
          </div>
        )}
      </div>
    );
  }

  // Generic decoded view (keeps X-Ray honest: show what actually arrived)
  const shown: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (k === "quote" && v && typeof v === "object") {
      const q = v as Record<string, unknown>;
      shown.quote = { priceUsd: q.priceUsd, ageSecs: q.ageSecs, cached: q.cached };
    } else {
      shown[k] = v;
    }
  }
  return <pre style={mono}>{JSON.stringify(shown, null, 1)}</pre>;
}

export default function ProtocolXRayFeed({ events, busy }: Props) {
  const lastByStage = new Map<number, XRayEvent>();
  for (const e of events) lastByStage.set(e.stage, e); // events append in order

  const firstPending = STAGES.find((s) => !lastByStage.get(s.n))?.n ?? null;
  const activeStage = busy ? firstPending : null;

  return (
    <div>
      {STAGES.map((s) => {
        const ev = lastByStage.get(s.n);
        const isActive = activeStage === s.n;
        const status = ev?.status ?? (isActive ? "running" : "pending");
        const accent =
          status === "ok" ? "#16a34a" : status === "fail" ? "#dc2626" : isActive ? "#3b82f6" : "#3b465c";
        const icon =
          status === "ok" ? "✓" : status === "fail" ? "✗" : isActive ? "…" : String(s.n);

        return (
          <div key={s.n} style={card(accent)}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span style={dot(accent, status === "pending" ? "#8b93a7" : undefined)}>{icon}</span>
              <div>
                <div style={{ color: "#e6e9ef", fontSize: 14, fontWeight: 600 }}>
                  {s.n}. {s.name}
                </div>
                <div style={{ color: "#8b93a7", fontSize: 11 }}>
                  {ev
                    ? ev.status === "fail"
                      ? "blocked"
                      : new Date(ev.at).toLocaleTimeString()
                    : isActive
                      ? "working…"
                      : "waiting"}
                </div>
              </div>
            </div>
            {ev && (
              <div style={{ marginTop: 8, borderTop: "1px solid #1c2330", paddingTop: 8 }}>
                <div
                  style={{
                    fontSize: 13,
                    color: ev.status === "fail" ? "#f87171" : "#cbd5e1",
                    marginBottom: 2,
                  }}
                >
                  {ev.title}
                </div>
                {stageDetail(ev)}
              </div>
            )}
          </div>
        );
      })}

      <details style={{ marginTop: 6 }}>
        <summary style={{ color: "#8b93a7", fontSize: 12, cursor: "pointer" }}>
          raw event log ({events.length})
        </summary>
        <pre style={{ ...mono, maxHeight: 180, overflowY: "auto", color: "#8b93a7" }}>
          {events.length === 0
            ? "— no events yet: run a challenge —"
            : events
                .map(
                  (e) =>
                    `${new Date(e.at).toLocaleTimeString()} [${e.stage}:${e.status}] ${e.title}`,
                )
                .join("\n")}
        </pre>
      </details>
    </div>
  );
}
