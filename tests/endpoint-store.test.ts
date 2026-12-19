import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  createEndpointSchema,
  createEndpointStore,
} from "../src/lib/store/endpoint-store";

const G = Keypair.random().publicKey();

const valid = (over: Record<string, unknown> = {}) => ({
  slug: "premium-weather",
  name: "Premium Weather API",
  priceUsd: 0.03,
  payTo: G,
  payloadPreset: "market-brief",
  ...over,
});

describe("createEndpointSchema", () => {
  it("accepts a valid request", () => {
    const r = createEndpointSchema.safeParse(valid());
    expect(r.success).toBe(true);
  });

  it("rejects bad slugs", () => {
    for (const slug of ["UPPER", "a", "has_underscore", "-lead", "trail-", "x".repeat(33)]) {
      expect(createEndpointSchema.safeParse(valid({ slug })).success, `slug=${slug}`).toBe(false);
    }
  });

  it("rejects invalid prices", () => {
    for (const priceUsd of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1001]) {
      expect(createEndpointSchema.safeParse(valid({ priceUsd })).success, `price=${priceUsd}`).toBe(false);
    }
  });

  it("rejects non-Stellar payTo addresses", () => {
    expect(createEndpointSchema.safeParse(valid({ payTo: "not-an-address" })).success).toBe(false);
    expect(createEndpointSchema.safeParse(valid({ payTo: "" })).success).toBe(false);
  });

  it("rejects unknown payload presets", () => {
    expect(createEndpointSchema.safeParse(valid({ payloadPreset: "evil" })).success).toBe(false);
  });
});

describe("endpoint store (memory mode)", () => {
  it("reports memory mode when Upstash env is unset", () => {
    const store = createEndpointStore();
    expect(store.mode).toBe("memory");
  });

  it("lists seeded demo endpoints", async () => {
    const store = createEndpointStore();
    const list = await store.list();
    const slugs = list.map((e) => e.slug);
    expect(slugs).toEqual(expect.arrayContaining(["fx-oracle", "code-audit", "market-brief"]));
  });

  it("creates, reads back, and merges with seeds", async () => {
    const store = createEndpointStore();
    const ep = {
      slug: "my-custom-api",
      name: "My Custom API",
      description: "test",
      priceUsd: "0.04",
      payTo: G,
      demoKind: "market-brief" as const,
      createdAt: new Date().toISOString(),
    };
    const { persisted } = await store.create(ep);
    expect(persisted).toBe(false); // memory mode → ephemeral

    expect((await store.get("my-custom-api"))?.priceUsd).toBe("0.04");
    const list = await store.list();
    expect(list.some((e) => e.slug === "my-custom-api")).toBe(true);
    expect(list.some((e) => e.slug === "fx-oracle")).toBe(true); // seeds untouched
  });

  it("rejects duplicate slugs", async () => {
    const store = createEndpointStore();
    const ep = {
      slug: "dup-slug",
      name: "Dup",
      description: "",
      priceUsd: "0.01",
      payTo: G,
      demoKind: "code-audit" as const,
      createdAt: "",
    };
    await store.create(ep);
    await expect(store.create({ ...ep, name: "Dup 2" })).rejects.toMatchObject({ code: "DUPLICATE" });
  });

  it("rejects reserved seed slugs", async () => {
    const store = createEndpointStore();
    await expect(
      store.create({
        slug: "fx-oracle",
        name: "Hijack",
        description: "",
        priceUsd: "9.99",
        payTo: G,
        demoKind: "fx-snapshot",
        createdAt: "",
      }),
    ).rejects.toMatchObject({ code: "RESERVED" });
  });

  it("isolates customs between store instances (no cross-test leakage)", async () => {
    const a = createEndpointStore();
    await a.create({
      slug: "iso-check",
      name: "A",
      description: "",
      priceUsd: "0.01",
      payTo: G,
      demoKind: "market-brief",
      createdAt: "",
    });
    const b = createEndpointStore();
    expect(await b.get("iso-check")).toBeUndefined();
  });
});
