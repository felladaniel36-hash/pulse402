# Pulse402

**x402 debugging workbench with oracle-priced HTTP 402 payment gating on Stellar Testnet.**

Pulse402 lets API creators price endpoints in **USD** (converted to exact XLM stroops at request time via the Reflector Testnet oracle with a staleness gate) and gives developers and AI agent operators a **Protocol X-Ray** to inspect HTTP `402` negotiations, enforce **pre-signing spend guardrails**, and verify on-chain settlement receipts.

![Pulse402 workbench — X-Ray settling a live payment](docs/e2e-workbench.png)

**Contents**

1. [Quick Start](#quick-start) — install, set up Testnet accounts, run
2. [Using the workbench — step by step](#using-the-workbench--step-by-step) — the full user journey through the UI
3. [How it works (developer view)](#how-it-works-developer-view) — wire protocol, pricing, guardrails, stages
4. [Project structure](#project-structure) — where things live and where to change them
5. [Verified on Stellar Testnet](#verified-on-stellar-testnet) — live transaction evidence
6. [Troubleshooting](#troubleshooting) · [Deploy to Vercel](#deploy-to-vercel) · [License](#license)

---

## Quick Start

**Requirements:** Node.js `>= 22` (verified on Node 22 and Node 26 LTS) and npm 9+.

```bash
npm install && npm run setup && npm run dev
```

> **Windows:** the default Windows PowerShell (5.1) doesn't accept `&&` — run the three commands one at a time (or join them with `;`).
>
> **First time on a machine?** Install Node in its **own** window (`winget install OpenJS.NodeJS.LTS` or nodejs.org LTS), then **close that window completely and open a fresh one** before running anything else — a terminal never sees PATH changes made after it started. Verify in the fresh window with `node -v` first. See Troubleshooting if `npm` is still "not recognized".

### First run, step by step

**1 · Install dependencies** — from the project folder:

```bash
npm install
```

Expected: `added 113 packages` (±) and `found 0 vulnerabilities`. npm 11 may print an `install-scripts` warning about `esbuild` — harmless, its binary ships as an optional dependency.

**2 · One-time Testnet setup** — creates `.env` from `.env.example`, then generates and Friendbot-funds three accounts:

```bash
npm run setup
```

Expected: `Created .env from .env.example`, three lines ending in `✓ ... funded via friendbot`, and an account table with Stellar Expert links. The keys it writes are **Testnet-only and gitignored** — never commit `.env`, never fund these accounts on mainnet. If Friendbot throttles, wait ~15–20 seconds and rerun `npm run setup`; re-running is safe.

**3 · Start the workbench** — keep this window open:

```bash
npm run dev
```

Expected: `✓ Ready in ...`, `Local: http://localhost:3000`, and `GET / 200` once you open it. Stop with `Ctrl+C`. On any later visit only this step is needed — `.env` and the funded accounts persist.

**4 · Open <http://localhost:3000> and take the first journey** (~5 minutes): follow [Using the workbench](#using-the-workbench--step-by-step) below — it walks the same path with what to expect at each step.

**5 · Optional — verify from a second terminal:** the commands in [Verification Commands](#verification-commands) (unit tests need no network; the proofs and the E2E do).

---

## Using the workbench — step by step

Every button below is labeled exactly as it appears in the UI.

### 1 · Create and fund a sandbox wallet

1. The top bar shows `● no wallet` with a **Create sandbox wallet** button — click it.
2. The pill becomes `● G…address · balance · + Fund · ✕`. The key is a burner Ed25519 pair stored in `sessionStorage` — it lives only in this tab and is forgotten when the tab closes (the pill's tooltip says so). Signing never leaves the browser.
3. Click **+ Fund**. Expected: `Funded with 10,000 testnet XLM` and a live balance. On a throttle message, wait ~15–20 s and tap again — your key is preserved.

### 2 · Choose an endpoint and set your guardrails

1. **Paywalled endpoint** — a dropdown of everything for sale: the three seeded demos (`Live FX & Rate Snapshot — $0.01/call`, `Code Audit Score`, `Market Brief`) plus anything you create in the Creator Studio.
2. **Max per call (XLM)** and **Session budget (XLM)** — the pre-signing spend guardrails. Every challenge is checked against both *before* a signature exists: an over-cap request stops with `PER_CALL_CAP` / `SESSION_BUDGET` and nothing is ever signed.
3. The **session spent** meter under the fields tracks cumulative spend against the budget.

### 3 · Inspect the challenge — watch the Protocol X-Ray

Click **1 · Inspect challenge**. The X-Ray panel on the right streams the four stages of the x402 v2 handshake:

| Stage | What you're seeing |
|---|---|
| **1. 402 Challenge** | The decoded `PAYMENT-REQUIRED`: price in stroops, `payTo`, network, asset, ledger expiry |
| **2. Oracle Quote & Policy Guard** | The live Reflector XLM/USD quote that priced this request, and the guardrail verdict |
| **3. SEP-43 Auth Signed** | The authorization entry your browser signs with the session key |
| **4. 200 Settled + On-Chain Proof** | The settlement receipt: tx hash, stroops, and a **verify on Stellar Expert** link |

The flow pauses at **`Decoded invoice: review before signing`** with **`✓ all checks passed`** — the invoice table shows the USD price, the oracle rate used, and the exact XLM/stroops you are about to authorize.

### 4 · Approve and settle

Click **2 · Approve & Settle**. The browser signs the SEP-43 entry, the facilitator broadcasts a fee-sponsored transaction, and the workbench shows:

- **`✓ Settled on-chain`** with the transaction receipt and a **verify on Stellar Expert** link (the link opens the real testnet transaction — if the explorer is slow to index, give it a moment and refresh),
- the session spend meter increments,
- the wallet balance refreshes from Horizon.

### 5 · Auto-pay runs and session reset

- **▶ Auto-pay run** (the number field sets how many calls, default 3) — runs inspect → settle repeatedly and ends with a summary card: **`Auto-run: N settled, M failed`**. If the oracle quote moves mid-run, the affected call refuses to settle stale pricing and reports `Payment terms changed since the 402 challenge` — that's the guardrail working, not a bug.
- **Reset session** — zeroes the spend meter back to `0 XLM` (the wallet and its balance stay).

### 6 · Creator Studio — wrap your own endpoint in a 402

1. Expand **Creator Studio (+)** in the left column.
2. Fill in:
   - **Endpoint name** — display name (the slug auto-fills from it),
   - **Slug** — the URL id; your endpoint becomes `/api/gateway/<slug>`,
   - **Price (USD)** — per-call price in USD, priced to XLM at request time by the oracle,
   - **Payload preset** — what a paying caller receives: `market-brief` / `code-audit` (labeled demo fixtures) or `fx-snapshot` (a live oracle quote),
   - **payTo address** — where the XLM goes; it auto-fills from your sandbox wallet and must be a valid `G…` address.
3. Click **Generate x402 endpoint**. Expected: `✓ /api/gateway/<slug> is live — selected in the picker`, and two copy-ready snippets appear — a bare `curl` and a TypeScript client using `@x402/fetch`.
4. The amber banner tells you the storage mode: without Upstash env vars, custom endpoints live in process memory (gone on restart); the three seeded demos always work.

### 7 · Call your endpoint like any external client

Your new endpoint is already selected in the picker — steps 1–4 above are the manual version of what any client does. From a terminal:

```bash
curl -i http://localhost:3000/api/gateway/<slug>
# → HTTP/1.1 402 Payment Required  (PAYMENT-REQUIRED header carries the price)
```

A real client retries with a `PAYMENT-SIGNATURE` header (the snippet the studio gives you does exactly this) and receives `200 OK` with the payload plus a `PAYMENT-RESPONSE` receipt containing `receipt.txHash`. The Protocol X-Ray shows every one of those hops when you drive it from the UI.

### 8 · Reading the rest of the page

- The hero states the product in one screen; the facts row shows the test count, X-Ray stages, and the oracle freshness gate.
- **Workbench** and **Checks** in the top bar jump to the section and the closing statement; on phones they live behind the menu button.
- The X-Ray's gradient-mesh ground has a pause/play disc on desktop (it rests as a still image on phones and under reduced-motion).
- The closing statement's letters assemble as you scroll into it, and the footer band carries a second live mesh.

---

## How it works (developer view)

### The 402 loop

```text
Client                          /api/gateway/<slug>                 Facilitator (@x402/stellar)
  │  GET (no payment)                 │                                        │
  │──────────────────────────────────►│ price from live oracle (900s gate)     │
  │◄── 402 PAYMENT-REQUIRED ──────────│ amount = floor(usd / price × 10⁷)      │
  │                                   │                                        │
  │  retry + PAYMENT-SIGNATURE        │                                        │
  │──────────────────────────────────►│ verify(): format, network, asset,      │
  │                                   │          expiry, guardrail caps        │
  │  browser signs SEP-43 entry ◄─────│ settle(): XLM SAC transfer, fee        │
  │                                   │          sponsored by facilitator ─────►│
  │◄── 200 + payload ────────────────│◄── receipt (txHash) ───────────────────│
  │      + PAYMENT-RESPONSE           │                                        │
```

- **Both hops re-price from the live oracle.** If the quote moved between challenge and payment (5-minute buckets), the server answers `400 — Payment terms changed since the 402 challenge` instead of settling a stale price.
- **Nothing is signed before the guardrails pass.** The policy runs on the decoded challenge, not on trust.

### Pricing

```text
stroops = floor(usdPrice × 10⁷ / xlmUsd)     // exact integer atomic units
```

The rate comes from the Reflector Pulse `XLM/USD` contract (`CCYOZ…RN63`) and must be fresher than `ORACLE_MAX_AGE_SECS` (default **900 s**). Stale or unavailable quotes are rejected loudly — the gateway never guesses.

### Pre-signing guardrails

Checked in order on every challenge, before the signer is invoked:

1. Challenge shape and required fields
2. CAIP-2 network must be `stellar:testnet`
3. Asset allowlist — the native XLM SAC contract only
4. Ledger expiration window still open
5. `PER_CALL_CAP` — this call ≤ Max per call
6. `SESSION_BUDGET` — cumulative spend ≤ Session budget

A failure stops the flow with its code shown in the X-Ray and produces **no signature and no transaction**.

### Wallet model

`src/lib/wallet/` generates a burner keypair per browser tab (`sessionStorage`), funds it through Friendbot, and reads balances from Horizon. The secret is used only in-page for SEP-43 signing; **✕** in the pill forgets it. There is no custodial server key for the payer anywhere.

### Storage modes

`src/lib/store/endpoint-store.ts` detects `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`:

- **upstash** — Creator Studio endpoints persist across serverless invocations and restarts;
- **memory** — zero-config fallback; custom endpoints live only for the running process and the UI shows the ephemeral banner. The three seeded demo endpoints exist in both modes.

### Live on-chain vs. Demo-Seeded

**Live on Stellar Testnet:**

- **Oracle Pricing:** Reflector Pulse `XLM/USD` quotes (prices visibly shift between requests).
- **Settlements:** Real on-chain XLM SAC transfers via `@x402/stellar` with facilitator fee sponsorship.
- **Wallets & Signing:** Friendbot-funded Testnet keypairs; SEP-43 authorization entries signed in-browser.

**Demo-Seeded / Ephemeral:**

- **Payload Presets:** `fx-oracle` returns the live oracle quote; `code-audit` and `market-brief` return labeled sample JSON payloads (their pricing and payment rails are live).
- **Storage Mode:** Without Upstash Redis credentials, custom endpoints created in Creator Studio live in process memory (`storage: "memory"`, `persisted: false`) and the UI displays an ephemeral-mode banner. The pre-seeded demo endpoints always remain available.

---

## Project structure

```text
src/lib/oracle-pricer.ts         Reflector XLM/USD quotes, 900s freshness gate, USD -> stroop math
src/lib/gateway.ts               x402 v2 core: challenge (402) -> verify -> settle -> 200
src/lib/guardrails/              Pre-signing spend policy (cap, budget, expiry, asset/network)
src/lib/x402/client-runner.ts    Protocol X-Ray event engine (inspect, approve, auto-pay)
src/lib/wallet/                  Session burner wallet, Friendbot funding, Horizon balance
src/lib/store/endpoint-store.ts  Zod-validated endpoint registry (Upstash Redis or memory fallback)
src/lib/payloads.ts              Payload presets (honest about which are fixtures)
src/app/api/gateway/[slug]       Dynamic oracle-priced x402 route handler
src/app/api/endpoints            GET/POST endpoint registry (Creator Studio)
src/app/api/health               Network status, oracle freshness & facilitator balance
src/components/Workbench.tsx     The page: hero, controls, X-Ray, Creator Studio
src/components/ProtocolXRayFeed.tsx  Stage renderer for the X-Ray stream
scripts/                         seed-testnet, proofs, browser E2E, POV walkthrough, oracle probe
```

**Where to change what:**

| You want to… | Touch |
|---|---|
| Add or edit a payload preset | `src/lib/payloads.ts` (label fixtures honestly) |
| Add a guardrail rule | `src/lib/guardrails/spend-policy.ts` (+ its failure code) |
| Change wire-protocol or pricing behavior | `src/lib/gateway.ts` |
| Add/rename an X-Ray stage | `src/lib/x402/client-runner.ts` + `ProtocolXRayFeed.tsx` |
| Change the UI journey | `src/components/Workbench.tsx`, `src/app/page.tsx`, `public/styles/app.css` |
| Seed or reset Testnet accounts | `npm run setup` (`scripts/seed-testnet.ts`) |

**Wire protocol (x402 v2):** `PAYMENT-REQUIRED` (`402`, base64 JSON) → `PAYMENT-SIGNATURE` (retry) → `PAYMENT-RESPONSE` (settlement proof).

---

## Verified on Stellar Testnet

| Verification | Result |
|---|---|
| **Oracle-Priced HTTP `402` Loop** (`GET → 402 → sign → settle → 200`) | ✅ [`e459e764…5319fc3`](https://stellar.expert/explorer/testnet/tx/e459e76400b9fdd49d5b3440996aa1927f285680d3dedc82c4394f7275319fc3) — paid **873,500 stroops** XLM priced live at `$0.11448/XLM` (5.4s end-to-end) |
| **Native XLM SAC Settlement & Fee Sponsorship** | ✅ [`4f5d1ef7…46cae249`](https://stellar.expert/explorer/testnet/tx/4f5d1ef79216ad5c2c60a03a168ff8358778762d810b6a8e75516c4946cae249) — ledger `6,279,788`, facilitator sponsored fees |
| **Pre-Signing Spend Guardrail Block** | ✅ Verified `PER_CALL_CAP` blocks before signer invocation; valid run settled [`0ed3177a…f481fa`](https://stellar.expert/explorer/testnet/tx/0ed3177a66cb032f85d39cc7de6dda536bf60550e3061a325fb53a36adf481fa) |
| **Browser E2E (Real Wallet + Client SEP-43 Signing)** | ✅ Headless Chromium E2E passed: [`efd15ffc…49328a`](https://stellar.expert/explorer/testnet/tx/efd15ffca85ad5daf9d53db818451a2bc4968ff160aa12a19276d1835049328a) |
| **Creator Studio Runtime Endpoint** | ✅ `POST /api/endpoints` (`premium-weather`, `$0.03`) settled [`7578402d…e152851`](https://stellar.expert/explorer/testnet/tx/7578402df3a370caf33e822da56d4cd0d04bc36136604f24dcd65f809e152851) |
| **Automated Test Suite & Strict Build** | ✅ `npm test` (48/48 passing) & `next build` (`strict: true`) |

### Verification Commands

```bash
npx playwright install chromium   # one-time on a fresh machine: browser for the E2E test
npm test                 # Run 48 unit & gateway contract tests (no network required)
npm run pov              # Browser walkthrough: 58 UI checks across desktop and phone
npm run oracle:probe     # Query the Reflector XLM/USD feed directly
npm run proof:gateway    # Execute live 402 -> sign -> settle -> 200 loop with tx hash
npm run proof:xray       # Run guardrail block + 4-stage settlement proof
npm run test:e2e         # Run browser E2E test against running server
```

> **Note:** Stellar Testnet Friendbot occasionally rate-limits back-to-back funding requests from the same IP. If **+ Fund** reports a throttle, wait ~15–20 seconds and retry—your local burner key is preserved.

---

## Troubleshooting

Paste-or-search the exact error you see:

| Error message | Cause | Fix |
|---|---|---|
| `npm : The term 'npm' is not recognized as the name of a cmdlet...` | Node.js is not installed, **or** it was just installed but you kept using the same window — PowerShell only picks up the installer's PATH in a **new** window, so verifying in the window where you installed always fails | 1) `winget install OpenJS.NodeJS.LTS` (or nodejs.org LTS). 2) **Close that PowerShell window entirely and open a brand-new one** — this must happen *between* installing and verifying, not after both. 3) In the new window: `node -v` (needs `v22+`), then run the Quick Start steps. If a new window still fails (the terminal app or Explorer itself is still holding the old PATH): fix the current window without rebooting — `$env:Path += ';C:\\Program Files\\nodejs'` then `node -v`; persist it for future windows with `[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';C:\\Program Files\\nodejs', 'User')`. Nuclear option: sign out/in (or reboot), or call it directly: `& 'C:\\Program Files\\nodejs\\node.exe' -v` |
| `npm.ps1 cannot be loaded because running scripts is disabled on this system` | Windows PowerShell's default execution policy (`Restricted`) blocks the `npm.ps1` wrapper that ships with Node — the install itself is fine | `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` (confirm with `Y`; user-scoped, no admin needed), then `npm -v`. If policy is enforced by group policy and that command is denied: prefix every command with `npm.cmd` instead (`npm.cmd install`, `npm.cmd run dev`), or run the steps in `cmd.exe`, which also accepts `&&` |
| `The token '&&' is not a valid statement separator in this version` | Windows PowerShell 5.1 (the Windows default) does not support `&&` | Run the commands one at a time (`npm install`, then `npm run setup`, then `npm run dev`) or join them with `;` — PowerShell 7+, cmd, macOS and Linux accept `&&` as written |
| `Error: listen EADDRINUSE :::3000` from `npm run dev` | a previous dev server is still running in another window | Close that window (or end the `node` process), or start on another port: `npx next dev --port 3001` |
| `Executable doesn't exist ... chromium` during `npm run test:e2e` | Playwright's browser is downloaded per machine, not shipped with `npm install` | One-time: `npx playwright install chromium` |
| `npm run setup` stalls or reports a Friendbot error while funding | Stellar Testnet Friendbot throttles back-to-back funding from the same IP | Wait ~15–20 seconds and rerun `npm run setup` — it is safe to re-run; nothing half-created survives a rerun |

---

## Deploy to Vercel

Set these Production environment variables (see `.env.example`):

| Variable | Required | Value / Notes |
|---|---|---|
| `FACILITATOR_STELLAR_SECRET` | Yes | Funded Testnet facilitator secret key (never commit) |
| `PAY_TO_PUBLIC` | Yes | Recipient Testnet `G...` public key |
| `REFLECTOR_PULSE_CONTRACT_ID` | Yes | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |
| `XLM_SAC_CONTRACT_ID` | Yes | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| `ORACLE_MAX_AGE_SECS` | Optional | `900` (default) |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Optional | Enables persistent Creator Studio endpoints across serverless invocations |

Post-deploy check: `GET /api/health` confirms facilitator XLM balance (`> 100` XLM recommended) and active oracle freshness.

---

## License

[MIT](LICENSE) — Copyright (c) 2026 Pulse402.
