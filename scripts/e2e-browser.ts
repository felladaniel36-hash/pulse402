/**
 * e2e-browser.ts — real-browser end-to-end test of the workbench UI.
 *
 * Drives the actual page in headless Chromium:
 *   create wallet → Friendbot fund → inspect 402 → approve & settle → tx link.
 * Captures page errors (e.g. bundling/polyfill issues) and a screenshot.
 *
 * Usage: npm run test:e2e        (requires `npm run dev` on :3000)
 */
import { chromium } from "playwright";

const BASE = process.env.GATEWAY_URL ?? "http://localhost:3000";

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error") problems.push(`console.error: ${t.slice(0, 300)}`);
    if (t.includes("[fund]")) console.log(`  browser: ${t}`);
  });
  // capture raw simulateTransaction exchanges for post-mortem
  const simLogs: string[] = [];
  page.on("response", (res) => {
    if (!res.url().includes("soroban")) return;
    void (async () => {
      try {
        const post = res.request().postData() ?? "";
        if (post.includes("simulateTransaction")) {
          const body = (await res.text()).slice(0, 1500);
          simLogs.push(`POST simulateTransaction → ${res.status()}\n${body}`);
        }
      } catch {
        /* body unavailable */
      }
    })();
  });

  console.log(`[1/6] open ${BASE}`);
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60_000 });

  console.log("[2/6] create sandbox wallet");
  await page.getByRole("button", { name: /Create sandbox wallet/ }).click();

  console.log("[3/6] fund via Friendbot + wait for balance");
  await page.getByRole("button", { name: /\+ Fund/ }).click();
  await page.waitForFunction(
    () => /\d[\d,.]*\s*XLM/.test(document.body.innerText),
    undefined,
    { timeout: 45_000 },
  );

  console.log("[4/6] inspect challenge → decoded invoice");
  await page.getByRole("button", { name: /Inspect challenge/ }).click();
  await page.getByText("Decoded invoice").waitFor({ timeout: 30_000 });
  await page.getByText("all checks passed").waitFor({ timeout: 10_000 });

  console.log("[5/6] approve & settle (browser-side SEP-43 signing)");
  const approve = page.getByRole("button", { name: /Approve/ });
  await page.waitForFunction(
    () => {
      const b = [...document.querySelectorAll("button")].find((x) =>
        x.textContent?.includes("Approve"),
      );
      return !!b && !(b as HTMLButtonElement).disabled;
    },
    undefined,
    { timeout: 10_000 },
  );
  await approve.click();

  console.log("[6/6] wait for on-chain settlement proof");
  try {
    await page.getByText("Settled on-chain").waitFor({ timeout: 120_000 });
  } catch (err) {
    const shot = "e2e-failure.png";
    await page.screenshot({ path: shot, fullPage: true });
    const text = await page.evaluate(() => document.body.innerText.slice(0, 2500));
    console.error(`\n✗ settlement did not appear. Page state:\n${text}`);
    console.error(`failure screenshot: ${shot}`);
    if (simLogs.length) {
      console.error(`\n── last simulateTransaction exchanges (${simLogs.length}) ──`);
      for (const l of simLogs.slice(-3)) console.error(l);
    }
    if (problems.length) console.error("console/page errors:", problems.slice(0, 8));
    throw err;
  }
  const stage4 = await page.getByText("verify on Stellar Expert").first().isVisible();
  const shot = "e2e-workbench.png";
  await page.screenshot({ path: shot, fullPage: true });

  const txMatch = (await page.content()).match(/[0-9a-f]{64}/);
  await browser.close();

  console.log("\n══════════════════════════════════════════════");
  console.log("✓ BROWSER E2E PASSED (wallet → fund → inspect → approve → settle)");
  console.log(`  tx hash:  ${txMatch?.[0] ?? "n/a"}`);
  console.log(`  stage-4 Stellar Expert link visible: ${stage4}`);
  console.log(`  screenshot: ${shot}`);
  if (problems.length) {
    console.log(`\n  ⚠ ${problems.length} console/page error(s):`);
    for (const p of problems.slice(0, 8)) console.log(`    - ${p}`);
  } else {
    console.log("  console/page errors: none");
  }
  console.log("══════════════════════════════════════════════");
}

main().catch((e) => {
  console.error("E2E FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
