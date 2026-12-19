/**
 * /api/endpoints — Creator Studio registry API.
 * GET  → seeded demo + custom endpoints, plus storage mode (for the banner)
 * POST → validate (Zod) + persist (Upstash when configured, else ephemeral)
 */
import { StrKey } from "@stellar/stellar-sdk";
import { getEndpointStore } from "../../../lib/store/endpoint-store";
import { createEndpointSchema } from "../../../lib/store/endpoint-store";
import type { Endpoint } from "../../../lib/registry";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = getEndpointStore();
  const endpoints = await store.list();
  return Response.json({
    endpoints,
    storage: store.mode,
    ephemeral: store.mode === "memory",
    note:
      store.mode === "memory"
        ? "Ephemeral mode: custom endpoints persist only for the active process/session unless Upstash Redis env vars are set; pre-seeded demo endpoints always work."
        : null,
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createEndpointSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  if (!StrKey.isValidEd25519PublicKey(input.payTo)) {
    return Response.json({ error: "Validation failed", issues: [{ path: "payTo", message: "invalid G… address" }] }, { status: 400 });
  }

  const endpoint: Endpoint = {
    slug: input.slug,
    name: input.name,
    description: `Custom endpoint · $${input.priceUsd}/call · preset ${input.payloadPreset}`,
    priceUsd: String(input.priceUsd),
    payTo: input.payTo,
    demoKind: input.payloadPreset,
    createdAt: new Date().toISOString(),
  };

  try {
    const store = getEndpointStore();
    const { endpoint: created, persisted } = await store.create(endpoint);
    return Response.json(
      {
        endpoint: created,
        storage: store.mode,
        persisted,
        note:
          store.mode === "memory"
            ? "Ephemeral mode: custom endpoints persist only for the active process/session unless Upstash Redis env vars are set; pre-seeded demo endpoints always work."
            : null,
      },
      { status: 201 },
    );
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "DUPLICATE") {
      return Response.json({ error: `slug '${input.slug}' already exists` }, { status: 409 });
    }
    if (code === "RESERVED") {
      return Response.json({ error: `slug '${input.slug}' is reserved by a demo endpoint` }, { status: 409 });
    }
    console.error("endpoints POST failed:", err);
    return Response.json({ error: "Storage failure" }, { status: 500 });
  }
}
