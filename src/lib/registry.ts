/**
 * registry.ts — in-memory endpoint registry with deterministic demo seed.
 * (Upstash persistence is added later; per-invocation reseeding keeps the
 * hosted demo alive across serverless cold starts.)
 */

export type DemoKind = "fx-snapshot" | "code-audit" | "market-brief";

export type Endpoint = {
  slug: string;
  name: string;
  description: string;
  /** USD price per request, e.g. "0.01" */
  priceUsd: string;
  payTo: string;
  demoKind: DemoKind;
  createdAt: string;
};

export type Registry = {
  get(slug: string): Promise<Endpoint | undefined>;
  list(): Promise<Endpoint[]>;
  create(input: Endpoint): Promise<Endpoint>;
};

export function createRegistry(seed: Endpoint[]): Registry {
  const map = new Map<string, Endpoint>(seed.map((e) => [e.slug, e]));
  return {
    get: async (slug) => map.get(slug),
    list: async () => [...map.values()],
    create: async (input) => {
      map.set(input.slug, input);
      return input;
    },
  };
}

export function defaultSeed(payTo: string): Endpoint[] {
  const createdAt = "2026-12-16T00:00:00.000Z";
  return [
    {
      slug: "fx-oracle",
      name: "Live FX & Rate Snapshot",
      description: "Live Reflector XLM/USD oracle quote (the payload itself is on-chain-sourced data)",
      priceUsd: "0.01",
      payTo,
      demoKind: "fx-snapshot",
      createdAt,
    },
    {
      slug: "code-audit",
      name: "Code Audit Score",
      description: "Static demo fixture — clearly labeled sample payload",
      priceUsd: "0.05",
      payTo,
      demoKind: "code-audit",
      createdAt,
    },
    {
      slug: "market-brief",
      name: "Market Brief",
      description: "Static demo fixture — clearly labeled sample payload",
      priceUsd: "0.02",
      payTo,
      demoKind: "market-brief",
      createdAt,
    },
  ];
}
