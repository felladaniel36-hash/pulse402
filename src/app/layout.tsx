import type { Metadata } from "next";
import Script from "next/script";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Pulse402 — x402 workbench for Stellar",
  description:
    "Oracle-priced HTTP 402 payment gating, Protocol X-Ray, and spend guardrails on Stellar Testnet.",
  openGraph: {
    title: "Pulse402 — x402 workbench for Stellar",
    description:
      "Oracle-priced HTTP 402 payment gating, Protocol X-Ray, and spend guardrails on Stellar Testnet.",
    type: "website",
    images: [{ url: "/share.png" }],
  },
  twitter: { card: "summary_large_image", images: ["/share.png"] },
};

/* The head line: the hero's words wait for motion.js instead of flashing (motion.md, The hero's entrance). */
const enterLine =
  "document.documentElement.classList.add('m-enter');setTimeout(()=>document.documentElement.classList.add('m-enter-done'),700)";

/* The kit boots only after React has hydrated (Workbench dispatches p402:hydrated from its
   first effect), so system.js's DOM work — effect canvas, moment letters, hero classes — never
   races hydration. motion.js tolerates a late start by design (motion.md: the words fade in by
   CSS when the safety mark has passed). */
const bootLine = `(()=>{let done=false;const go=()=>{if(done)return;done=true;for(const s of ['/assets/system.js','/assets/motion/motion.js']){const e=document.createElement('script');e.type='module';e.src=s;document.body.appendChild(e);}};addEventListener('p402:hydrated',go,{once:true});})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    /* suppressHydrationWarning: the head line and the kit manage html-level attributes
       (m-enter, data-motion, data-tone…) around hydration — by design, not a mismatch. */
    <html lang="en" data-type="software" data-radius="sharp" data-buttons="tonal" suppressHydrationWarning>
      <head>
        <meta name="page-type" content="software" />
        <meta name="site-kind" content="software" />
        <meta name="theme-color" content="#0b0e14" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Sora:wght@400..700&family=Figtree:wght@400..600&family=Martian+Mono:wght@400..500&display=swap"
          rel="stylesheet"
        />
        {/* the kit: one system, its cards, the motion layer — then the app's page CSS */}
        <link rel="stylesheet" href="/assets/system.css" />
        <link rel="stylesheet" href="/assets/ui/cards.css" />
        <link rel="stylesheet" href="/assets/motion/motion.css" />
        <link rel="stylesheet" href="/styles/app.css" />
        <Script id="m-enter" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: enterLine }} />
        <Script id="kit-boot" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: bootLine }} />
      </head>
      <body>
        {children}
      </body>
    </html>
  );
}
