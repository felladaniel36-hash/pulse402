import Workbench from "../components/Workbench";

export default function Page() {
  return (
    <>
      {/* ── The nav: brand, section links, the main action (kit model header.nav) ── */}
      <header className="nav">
        <div className="wrap nav__bar">
          <a className="skip-link" href="#workbench">
            Skip to workbench
          </a>
          <a href="#top" className="nav__logo">
            Pulse402
          </a>
          <nav className="nav__links" aria-label="Sections">
            <span className="nav__item">
              <a className="nav__link" href="#workbench">
                Workbench
              </a>
            </span>
            <span className="nav__item">
              <a className="nav__link" href="#statement">
                Checks
              </a>
            </span>
          </nav>
          <div className="nav__actions">
            {/* the wallet pill lives here — Workbench portals it in so the
                bar carries the one action that creates a wallet */}
            <div className="nav-wallet" id="nav-wallet" />
          </div>
          {/* The kit's sheet button: below 1024 the section words live in the
              full-screen menu (system.css hides .nav__links there), so the bar
              needs the starter's toggle for them to be reachable at all. */}
          <button type="button" className="nav__toggle" aria-label="Menu" aria-expanded="false">
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M2 5h14M2 13h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </header>

      <main id="top">
        <Workbench />

        {/* ── The closing section: the page's one dealt moment (letters assemble) ── */}
        <section className="section statement" id="statement" data-moment="letters-assemble">
          <div className="wrap">
            <h2 className="mo-la">
              <span data-mo-split="words" data-mo-rows="4">
                x402 checks
                <br />
                before signing
              </span>
            </h2>
            <p className="mo-la__sub">
              The runner reads the challenge, prices the payment, and settles — then this page shows
              the proof.
            </p>
            <div className="btn-row">
              <a className="btn btn--primary" href="#workbench">
                Open the workbench
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* ── The closing footer: the name large, the columns right (kit model) ── */}
      <footer className="footer closing app-footer">
        <div className="wrap app-footer__inner">
          <div className="app-footer__call">
            <p className="app-footer__brand">Pulse402</p>
            <p className="footer__lede">Testnet XLM comes from the friendbot.</p>
            {/* the closing band's living ground: the kit's gradient-mesh in a
                frame — the animation the footer asked for, at rest (the kit
                forbids scroll-triggered reveals) */}
            <div className="frame footer-fx">
              <div data-fx="gradient-mesh" data-fx-live data-fx-seed="17" aria-hidden="true" />
            </div>
            <div className="app-footer__cols">
              <div>
                <p className="app-footer__label">Verify</p>
                <ul>
                  <li>oracle:probe</li>
                  <li>proof:x402</li>
                  <li>proof:gateway</li>
                  <li>proof:xray</li>
                </ul>
              </div>
              <div>
                <p className="app-footer__label">Stack</p>
                <ul>
                  <li>Soroban contracts</li>
                  <li>x402 v2 payloads</li>
                  <li>Upstash endpoint store</li>
                </ul>
              </div>
            </div>
          </div>
          <div className="app-footer__row">
            <span>2026 · Stellar Testnet only · demo software, no warranties</span>
          </div>
        </div>
      </footer>
    </>
  );
}
