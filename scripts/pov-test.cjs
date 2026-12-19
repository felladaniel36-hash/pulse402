/* Final user-POV walkthrough of pulse402 — every journey a visitor takes.
   Browse phases: ANY console/page error = FAIL.
   Flow phases (C/D): only the two errors the E2E documents as expected
   (402 paywall response, 404 probe) are tolerated. */
const { chromium } = require("playwright");

const BASE = "http://localhost:3000/";
const results = [];
let phase = "init";
const errors = []; // { phase, text }
const check = (name, ok, detail = "") => {
  results.push({ phase, name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} [${phase}] ${name}${detail ? " — " + detail : ""}`);
};
// 402: the x402 paywall the flows are built on (flow phases only).
// 404: Horizon saying a just-created burner has no ledger account yet — chain
//      truth, E2E-documented, appears whenever a wallet is created.
// 400: only the deliberate invalid-price submit against /api/endpoints in D.
const allowed = (t, url, ph) =>
  /status of 402/.test(t) ||
  (/status of 404/.test(t) && /horizon-testnet\.stellar\.org\/accounts\//.test(url)) ||
  (/status of 400/.test(t) && /\/api\/endpoints/.test(url) && ph === "D studio");

function watch(page, allowFlows) {
  page.on("pageerror", (e) => errors.push({ phase, text: "pageerror: " + e.message.slice(0, 200), allow: false }));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text().slice(0, 200);
    const url = (m.location() && m.location().url) || "";
    errors.push({ phase, text: t + (url ? " @ " + url : ""), allow: allowFlows ? allowed(t, url, phase) : allowed(t, url, phase) && !/status of 402/.test(t) });
  });
}

(async () => {
  const browser = await chromium.launch();

  /* ═════════ A. desktop cold load ═════════ */
  {
    phase = "A load";
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    watch(page, false);
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(2500);

    check("title", (await page.title()).includes("Pulse402"), await page.title());
    const h1 = await page.locator("h1").first().textContent();
    check("h1", h1?.includes("x402 workbench"), h1?.trim());
    check("nav wordmark", (await page.locator(".nav__logo").textContent())?.trim() === "Pulse402");
    check("nav mark removed", (await page.locator(".nav__logo .mark").count()) === 0);
    check("nav links + action", (await page.locator("header.nav .nav__link").count()) === 2 && (await page.locator("header.nav .btn").count()) === 1);
    check("hero pill", await page.locator(".pill--live").isVisible());
    check("hero lead", await page.locator(".app-hero__lead").isVisible());
    const imgOk = await page.evaluate(() => { const i = document.querySelector(".hero-mock"); return !!i && i.naturalWidth > 0; });
    check("hero picture loaded", imgOk);
    check("hero facts (3)", (await page.locator(".hero-facts > div").count()) === 3);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check("brand ground", bg === "rgb(11, 14, 20)", bg);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check("no horizontal overflow", overflow <= 0, `delta ${overflow}`);
    check("one create-wallet button (strict-safe)", (await page.getByRole("button", { name: /Create sandbox wallet/ }).count()) === 1);
    const secHeights = await page.evaluate(() => [...document.querySelectorAll("main > section")].map((s) => Math.round(s.getBoundingClientRect().height)));
    // One screen MINIMUM, never a fixed height: fixed heights laid content
    // over the next section on short windows (the user-reported overlap) and
    // crushed the hero by 47px even at 1440×900. Sections now grow with
    // their content — the kit's own 640–1279/phone rule, extended to every
    // width. The cap keeps a real blowout failing.
    check("sections ≥ one screen (grow-past, capped)", secHeights.every((h) => h >= 900 - 2 && h <= 900 * 1.6), JSON.stringify(secHeights));
    await ctx.close();
  }

  /* ═════════ B. navigation, skip link, focus rings ═════════ */
  {
    phase = "B nav";
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    watch(page, false);
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(1500);

    await page.keyboard.press("Tab");
    const first = await page.evaluate(() => ({ cls: document.activeElement?.className || "", vis: (() => { const r = document.activeElement?.getBoundingClientRect(); return !!r && r.width > 1; })() }));
    check("first Tab = skip link, visible on focus", String(first.cls).includes("skip-link") && first.vis, JSON.stringify(first));
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    const jumped = await page.evaluate(() => Math.abs(document.querySelector("#workbench").getBoundingClientRect().top) < 120);
    check("skip link jumps to workbench", jumped);

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("header.nav").getByRole("link", { name: "Checks", exact: true }).click();
    await page.waitForTimeout(700);
    check("nav → Checks scrolls to statement", await page.evaluate(() => Math.abs(document.querySelector("#statement").getBoundingClientRect().top) < 90));
    await page.locator("header.nav").getByRole("link", { name: "Workbench", exact: true }).click();
    await page.waitForTimeout(700);
    check("nav → Workbench scrolls to workbench", await page.evaluate(() => Math.abs(document.querySelector("#workbench").getBoundingClientRect().top) < 90));

    // focus rings: walk a few Tab stops, each must show an indicator
    await page.evaluate(() => window.scrollTo(0, 0));
    let rings = 0, stops = 0;
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      const s = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        return { tag: el.tagName, outline: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== "none", color: cs.outlineColor };
      });
      if (!s) continue;
      stops++;
      if (s.outline || s.shadow) rings++;
    }
    check("every Tab stop shows a focus indicator", stops > 0 && rings === stops, `${rings}/${stops}`);
    const selRing = await page.evaluate(() => {
      const el = document.querySelector("#endpoint-select");
      el.focus();
      const cs = getComputedStyle(el);
      return cs.outlineColor + " " + cs.outlineStyle;
    });
    check("field focus ring = #93c5fd", selRing.startsWith("rgb(147, 197, 253)"), selRing);
    await ctx.close();
  }

  /* ═════════ C. the core journey: wallet → fund → inspect → approve → settle → auto-run → reset ═════════ */
  {
    phase = "C journey";
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    watch(page, true); // flows may produce the documented 402/404
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(1500);

    await page.getByRole("button", { name: /Create sandbox wallet/ }).click();
    await page.getByRole("button", { name: /\+ Fund/ }).waitFor({ timeout: 15000 });
    check("create wallet → +Fund appears", true);

    await page.getByRole("button", { name: /\+ Fund/ }).click();
    await page.waitForFunction(() => /\d[\d,.]*\s*XLM/.test(document.body.innerText), undefined, { timeout: 45000 });
    check("friendbot funding shows a balance", true);

    await page.getByRole("button", { name: /Inspect challenge/ }).click();
    await page.getByText("Decoded invoice").waitFor({ timeout: 30000 });
    await page.getByText("all checks passed").waitFor({ timeout: 10000 });
    check("inspect → decoded invoice + all checks passed", true);

    const approve = page.getByRole("button", { name: /Approve/ });
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes("Approve"));
      return !!b && !b.disabled;
    }, undefined, { timeout: 10000 });
    await approve.click();
    await page.getByText("Settled on-chain").waitFor({ timeout: 120000 });
    check("approve → settled on-chain", true);
    const expert = await page.getByText("verify on Stellar Expert").first().isVisible();
    const expertHref = await page.getByText("verify on Stellar Expert").first().getAttribute("href");
    check("stage-4 Stellar Expert proof link", expert && /stellar\.expert/.test(expertHref || ""), expertHref?.slice(0, 60));

    // auto-run: freshRun() clears the timeline and runAutonomous reports via
    // the summary card (shipped design since 85e5019) — expect "3 settled,
    // 0 failed" plus a grown session meter.
    const spendBefore = await page.locator(".meter-head b").textContent();
    await page.getByRole("button", { name: /Auto-pay run/ }).click();
    let c4ok = true;
    try {
      await page.waitForFunction(() => {
        const cards = [...document.querySelectorAll(".card--ok")];
        const ok = cards.some((c) => /Auto-run:\s*3 settled, 0 failed/.test(c.textContent || ""));
        const auto = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes("Auto-pay"));
        return ok && auto && !auto.disabled;
      }, undefined, { timeout: 120000 });
    } catch (e) {
      const diag = await page.evaluate(() => {
        const ok = [...document.querySelectorAll(".card--ok")].map((c) => c.textContent.trim().slice(0, 120));
        const fail = [...document.querySelectorAll(".card--fail")].map((c) => c.textContent.trim().slice(0, 200));
        const notice = [...document.querySelectorAll(".notice--err")].map((n) => n.textContent.trim().slice(0, 200));
        const auto = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes("Auto-pay"));
        return {
          okCards: ok, failCards: fail, notices: notice,
          autoDisabled: auto ? auto.disabled : "no-button",
          xray: (document.querySelector(".xray__status") || {}).textContent || "",
          err: (document.querySelector(".notice--err") || {}).textContent || "",
        };
      });
      check("auto-run settles (summary card)", false, "TIMEOUT after 120s | " + JSON.stringify(diag));
      check("auto-run grew session spend", false, "skipped after timeout");
      c4ok = false;
    }
    if (c4ok) {
    const autoCard = (await page.locator(".card--ok").last().textContent()).trim();
    const spendAfter = await page.locator(".meter-head b").textContent();
    const xstatus = (await page.locator(".xray__status").textContent()).trim();
    check("auto-run settles (summary card)", /3 settled, 0 failed/.test(autoCard), `${autoCard.slice(0, 60)} | spend ${spendBefore} -> ${spendAfter} | xray: ${xstatus}`);
    check("auto-run grew session spend", parseFloat(spendAfter) > parseFloat(spendBefore), `${spendBefore} -> ${spendAfter}`);

    }

    // reset session -> spend back to zero, summary cleared
    await page.getByRole("button", { name: /Reset session/ }).click().catch(() => {});
    await page.waitForTimeout(1200);
    const spent = await page.evaluate(() => {
      const t = document.body.innerText;
      const m = t.match(/session spent:\s*([\d.]+)/i);
      return m ? parseFloat(m[1]) : null;
    });
    const summaryGone = (await page.locator(".card--ok").count()) === 0;
    check("reset session -> spend cleared", spent === 0 && summaryGone, `session spent = ${spent}, summaryGone = ${summaryGone}`);
    await ctx.close();
  }

  /* ═════════ D. Creator Studio: validation + real generation ═════════ */
  {
    phase = "D studio";
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    watch(page, true);
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(1500);

    await page.locator("details.studio > summary").click();
    await page.getByLabel("Endpoint name").waitFor({ timeout: 5000 });
    check("studio expands", true);

    // empty form: Generate stays disabled — an empty submit cannot fire at all
    const gen = page.getByRole("button", { name: /Generate x402 endpoint/ });
    check("empty submit rejected (Generate disabled)", await gen.isDisabled(), "disabled until name + payTo are set");

    // wallet -> payTo prefills from the burner key
    await page.getByRole("button", { name: /Create sandbox wallet/ }).click();
    await page.waitForFunction(() => {
      const el = document.querySelector("#studio-payto");
      return el && typeof el.value === "string" && el.value.length === 56;
    }, undefined, { timeout: 15000 });
    const payTo = await page.getByLabel("payTo address").inputValue();
    check("payTo prefilled from the wallet", payTo.length === 56, payTo.slice(0, 8) + "…");

    const slug = "pov-" + String(Date.now()).slice(-6);
    await page.getByLabel("Endpoint name").fill("POV walkthrough");
    await page.getByLabel("Slug").fill(slug);

    // invalid price (0 is not positive) -> visible server-side rejection notice
    await page.getByLabel("Price (USD)").fill("0");
    check("Generate enabled once name + payTo set", await gen.isEnabled());
    await gen.click();
    await page.locator(".notice--err").waitFor({ state: "visible", timeout: 15000 });
    const errText = (await page.locator(".notice--err").first().textContent()) || "";
    check("invalid price rejected visibly (error notice)", /priceUsd|greater than 0|Validation failed/i.test(errText), errText.slice(0, 90));

    // fix the price -> real generation
    await page.getByLabel("Price (USD)").fill("0.03");
    await gen.click();
    await page.waitForFunction((s) => {
      const sel = document.querySelector("#endpoint-select");
      return sel && sel.value === s;
    }, slug, { timeout: 20000 });
    const okNotice = await page.getByText(/is live — selected in the picker/).isVisible().catch(() => false);
    const receipt = await page.getByText(/curl -i/).first().isVisible().catch(() => false);
    check("endpoint created + selected + receipt shown", okNotice && receipt, `slug ${slug} | notice ${okNotice} | curl ${receipt}`);
    await ctx.close();
  }

  /* ═════════ E. motion, moment, footer (desktop) ═════════ */
  {
    phase = "E motion";
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    watch(page, false);
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(1500);

    await page.locator(".xray-frame").scrollIntoViewIfNeeded();
    await page.waitForTimeout(2500);
    const frame = page.locator(".xray-frame");
    const a1 = await frame.screenshot();
    await page.waitForTimeout(900);
    const a2 = await frame.screenshot();
    let d1 = 0; for (let i = 0; i < Math.min(a1.length, a2.length); i++) if (a1[i] !== a2[i]) d1++;
    check("gradient mesh is moving", d1 > 1000, `${d1} bytes changed / 900ms`);

    const pause = page.locator(".loop-pause");
    check("pause button present", (await pause.count()) === 1);
    await pause.click();
    await page.waitForTimeout(400);
    const label1 = await pause.getAttribute("aria-label");
    const b1 = await frame.screenshot();
    await page.waitForTimeout(900);
    const b2 = await frame.screenshot();
    let d2 = 0; for (let i = 0; i < Math.min(b1.length, b2.length); i++) if (b1[i] !== b2[i]) d2++;
    check("pause stops the motion", label1?.includes("Play") && d2 < 500, `label "${label1}", ${d2} bytes changed`);
    await pause.click();
    await page.waitForTimeout(400);
    const c1 = await frame.screenshot();
    await page.waitForTimeout(900);
    const c2 = await frame.screenshot();
    let d3 = 0; for (let i = 0; i < Math.min(c1.length, c2.length); i++) if (c1[i] !== c2[i]) d3++;
    check("play resumes the motion", d3 > 1000, `${d3} bytes changed`);

    await page.locator("#statement").scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
    const moment = await page.evaluate(() => {
      const s = document.querySelector("#statement");
      return { live: s.classList.contains("is-live"), mo: !!s.querySelector(".mo-la"), mounted: s.hasAttribute("data-moment") };
    });
    check("letters-assemble moment is live", moment.mounted && moment.live && moment.mo, JSON.stringify(moment));
    // The one-button decision: only the hero card creates a wallet. The
    // statement's CTA and the nav action are scroll links with their own label.
    const sCta = page.locator("#statement .btn--primary");
    check("statement CTA is Open the workbench (not a wallet button)", (await sCta.count()) === 1 && ((await sCta.textContent()) || "").trim() === "Open the workbench");
    check("exactly one Create sandbox wallet on the page", (await page.getByText("Create sandbox wallet", { exact: true }).count()) === 1);
    await sCta.click();
    await page.waitForTimeout(700);
    check("statement CTA → workbench", await page.evaluate(() => Math.abs(document.querySelector("#workbench").getBoundingClientRect().top) < 90));
    await page.locator("header.nav .btn").click();
    await page.waitForTimeout(700);
    check("nav action → workbench", await page.evaluate(() => Math.abs(document.querySelector("#workbench").getBoundingClientRect().top) < 90));

    await page.locator("footer.app-footer").scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    check("footer lede + columns + legal", (await page.locator(".footer__lede").isVisible()) && (await page.locator(".app-footer__cols > div").count()) === 2 && (await page.locator(".app-footer__row").isVisible()));
    // The footer carries no links by design (Verify/Stack are plain rows) —
    // assert its content and that it sits below the statement, not over it.
    const footGeom = await page.evaluate(() => {
      const f = document.querySelector("footer.app-footer").getBoundingClientRect();
      const s = document.querySelector("#statement").getBoundingClientRect();
      const uls = document.querySelectorAll(".app-footer__cols ul");
      return {
        footTop: Math.round(f.top + scrollY),
        stmtBottom: Math.round(s.bottom + scrollY),
        verify: uls[0] ? uls[0].children.length : 0,
        stack: uls[1] ? uls[1].children.length : 0,
      };
    });
    check("footer columns + sits below statement (no overlap)", footGeom.verify === 4 && footGeom.stack === 3 && footGeom.footTop >= footGeom.stmtBottom - 1, JSON.stringify(footGeom));
    await ctx.close();
  }

  /* ═════════ F. phone (390×844) ═════════ */
  {
    phase = "F phone";
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    watch(page, false);
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(2000);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check("no horizontal overflow", overflow <= 0, `delta ${overflow}`);
    check("nav action visible", await page.locator("header.nav .btn").isVisible());
    check("hero facts visible (phone keeps the strip)", await page.locator(".hero-facts").isVisible());

    // below 1024 the section words live in the kit's sheet — open it via the toggle
    const toggle = page.locator("header.nav .nav__toggle");
    check("phone menu toggle visible", await toggle.isVisible());
    await toggle.click();
    await page.waitForSelector("header.nav.is-open", { timeout: 5000 });
    const expanded = await toggle.getAttribute("aria-expanded");
    check("menu sheet opens (aria-expanded)", expanded === "true", String(expanded));
    await page.locator("header.nav").getByRole("link", { name: "Checks", exact: true }).click();
    await page.waitForTimeout(900);
    const sheetClosed = (await page.locator("header.nav.is-open").count()) === 0;
    const atStatement = await page.evaluate(() => Math.abs(document.querySelector("#statement").getBoundingClientRect().top) < 90);
    check("sheet link → statement + sheet closes", sheetClosed && atStatement, `closed=${sheetClosed} atStatement=${atStatement}`);

    await page.getByRole("button", { name: /Create sandbox wallet/ }).click();
    await page.getByRole("button", { name: /\+ Fund/ }).waitFor({ timeout: 15000 });
    check("wallet creation works on phone", true);

    await page.locator("details.studio > summary").scrollIntoViewIfNeeded();
    await page.locator("details.studio > summary").click();
    await page.getByLabel("Endpoint name").waitFor({ timeout: 5000 });
    check("studio expands on phone", true);
    const sumH = await page.evaluate(() => Math.round(document.querySelector("details.studio > summary").getBoundingClientRect().height));
    check("studio summary ≥44px tall on phone", sumH >= 44, `${sumH}px`);

    await page.locator(".xray-frame").scrollIntoViewIfNeeded();
    await page.waitForTimeout(2000);
    const phoneFx = await page.evaluate(() => ({
      canvas: !!document.querySelector(".xray-frame [data-fx] canvas"),
      pause: !!document.querySelector(".loop-pause"),
    }));
    check("phone: mesh drawn, no pause button (kit rule)", phoneFx.canvas && !phoneFx.pause, JSON.stringify(phoneFx));

    check("footer legal visible", await page.locator(".app-footer__row").isVisible());
    await ctx.close();
  }

  /* ═════════ G. prefers-reduced-motion ═════════ */
  {
    phase = "G reduced";
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    watch(page, false);
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(2500);
    check("h1 at finished state", await page.locator("h1").isVisible());
    check("hero picture present", await page.evaluate(() => !!document.querySelector(".hero-mock")?.naturalWidth));
    await page.locator(".xray-frame").scrollIntoViewIfNeeded();
    await page.waitForTimeout(2000);
    const rm = await page.evaluate(() => ({
      canvas: !!document.querySelector(".xray-frame [data-fx] canvas"),
      pause: !!document.querySelector(".loop-pause"),
      letters: !!document.querySelector("#statement .mo-la"),
    }));
    check("reduced: still picture, no pause button, moment present", rm.canvas && !rm.pause && rm.letters, JSON.stringify(rm));
    await ctx.close();
  }

  await browser.close();

  /* ═════════ report ═════════ */
  const fails = results.filter((r) => !r.ok);
  const badErrors = errors.filter((e) => !e.allow);
  const expected = errors.filter((e) => e.allow);
  console.log("\n══════════ SUMMARY ══════════");
  console.log(`checks: ${results.length - fails.length}/${results.length} passed`);
  console.log(`unexpected errors: ${badErrors.length}`);
  badErrors.forEach((e) => console.log(`  ✗ [${e.phase}] ${e.text}`));
  console.log(`expected/documented errors (402 flows, fresh-wallet 404, D\u0027s 400): ${expected.length}`);
  expected.forEach((e) => console.log(`  · [${e.phase}] ${e.text}`));
  if (fails.length) {
    console.log("\nFAILED CHECKS:");
    fails.forEach((f) => console.log(`  ✗ [${f.phase}] ${f.name} — ${f.detail}`));
  }
  const ok = fails.length === 0 && badErrors.length === 0;
  console.log(`\nPOV RESULT: ${ok ? "ALL GREEN ✅" : "ISSUES FOUND ❌"}`);
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error("FATAL:", e && e.message);
  process.exit(2);
});
