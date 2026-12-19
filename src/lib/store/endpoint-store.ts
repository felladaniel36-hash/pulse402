/**
 * endpoint-store.ts — custom endpoint persistence with honest mode detection.
 *
 * - Upstash mode: UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN set
 *   → custom endpoints persist across serverless invocations.
 * - Memory mode: zero-config fallback → custom endpoints live only for this
 *   process/instance. The UI MUST show the ephemeral banner in this mode.
 *
 * The 3 pre-seeded demo endpoints are always available in BOTH modes.
 */
import { Redis } from "@upstash/redis";
import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import { defaultSeed, type Endpoint } from "../registry";

export type StorageMode = "upstash" | "memory";

export type EndpointStore = {
  mode: StorageMode;
  list(): Promise<Endpoint[]>;
  get(slug: string): Promise<Endpoint | undefined>;
  create(endpoint: Endpoint): Promise<{ endpoint: Endpoint; persisted: boolean }>;
};

/** Zod schema for POST /api/endpoints */
export const createEndpointSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/, "slug must be 3-32 chars: lowercase [a-z0-9-]"),
  name: z.string().min(1).max(80),
  priceUsd: z.number().positive().finite().max(1000),
  payTo: z.string().refine((v) => StrKey.isValidEd25519PublicKey(v), "invalid Stellar G… address"),
  payloadPreset: z.enum(["fx-snapshot", "code-audit", "market-brief"]),
});

export type CreateEndpointInput = z.infer<typeof createEndpointSchema>;

function seeds(): Endpoint[] {
  const payTo = process.env.PAY_TO_PUBLIC ?? "";
  return defaultSeed(payTo);
}

function upstashClient(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

export function createEndpointStore(): EndpointStore {
  const redis = upstashClient();
  const mode: StorageMode = redis ? "upstash" : "memory";
  // per-store-instance map: shared app-wide via getEndpointStore(),
  // isolated per instance in tests
  const memoryCustoms = new Map<string, Endpoint>();

  return {
    mode,

    async list(): Promise<Endpoint[]> {
      const custom = redis
        ? ((await redis.get<Endpoint[]>("pulse402:endpoints:list")) ?? [])
        : [...memoryCustoms.values()];
      const seedList = seeds();
      const seedSlugs = new Set(seedList.map((e) => e.slug));
      // customs never override seeded slugs (enforced at create time too)
      return [...seedList, ...custom.filter((e) => !seedSlugs.has(e.slug))];
    },

    async get(slug: string): Promise<Endpoint | undefined> {
      const seed = seeds().find((e) => e.slug === slug);
      if (seed) return seed;
      if (redis) {
        return (await redis.get<Endpoint>(`pulse402:endpoint:${slug}`)) ?? undefined;
      }
      return memoryCustoms.get(slug);
    },

    async create(endpoint: Endpoint): Promise<{ endpoint: Endpoint; persisted: boolean }> {
      if (seeds().some((e) => e.slug === endpoint.slug)) {
        throw Object.assign(new Error(`slug '${endpoint.slug}' is reserved`), { code: "RESERVED" });
      }
      if (redis) {
        const existing = await redis.get<Endpoint>(`pulse402:endpoint:${endpoint.slug}`);
        if (existing) {
          throw Object.assign(new Error(`slug '${endpoint.slug}' already exists`), { code: "DUPLICATE" });
        }
        await redis.set(`pulse402:endpoint:${endpoint.slug}`, endpoint);
        const list = (await redis.get<Endpoint[]>("pulse402:endpoints:list")) ?? [];
        list.push(endpoint);
        await redis.set("pulse402:endpoints:list", list);
        return { endpoint, persisted: true };
      }
      if (memoryCustoms.has(endpoint.slug)) {
        throw Object.assign(new Error(`slug '${endpoint.slug}' already exists`), { code: "DUPLICATE" });
      }
      memoryCustoms.set(endpoint.slug, endpoint);
      return { endpoint, persisted: false };
    },
  };
}

let cached: EndpointStore | null = null;
export function getEndpointStore(): EndpointStore {
  cached ??= createEndpointStore();
  return cached;
}
