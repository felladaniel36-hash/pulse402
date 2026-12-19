/**
 * gateway-instance.ts — lazy singleton wiring env → gateway handler.
 * Lazy so importing this module never crashes at build time when .env is absent.
 */
import { createGatewayHandler, type GatewayConfig } from "./gateway";
import { createOraclePricer } from "./oracle-pricer";
import { getEndpointStore } from "./store/endpoint-store";

export class MissingEnvError extends Error {
  constructor(readonly missing: string[]) {
    super(`Missing env vars: ${missing.join(", ")}. Run \`npm run setup\` first.`);
    this.name = "MissingEnvError";
  }
}

const REQUIRED = [
  "FACILITATOR_STELLAR_SECRET",
  "PAY_TO_PUBLIC",
  "REFLECTOR_PULSE_CONTRACT_ID",
  "XLM_SAC_CONTRACT_ID",
] as const;

let cached: ((req: Request, slug: string) => Promise<Response>) | null = null;

export function getGatewayHandler(): (req: Request, slug: string) => Promise<Response> {
  if (cached) return cached;

  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) throw new MissingEnvError(missing);

  const pricer = createOraclePricer({
    contractId: process.env.REFLECTOR_PULSE_CONTRACT_ID!,
    rpcUrl: process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org",
    publicKey: process.env.PAY_TO_PUBLIC!,
    networkPassphrase: process.env.NETWORK_PASSPHRASE ?? "Test SDF September 2015",
    maxAgeSecs: Number(process.env.ORACLE_MAX_AGE_SECS ?? 900),
  });

  const config: GatewayConfig = {
    // store-backed: seeds always present + custom endpoints (Upstash or memory)
    registry: getEndpointStore(),
    pricer,
    facilitatorSecret: process.env.FACILITATOR_STELLAR_SECRET!,
    xlmSacContract: process.env.XLM_SAC_CONTRACT_ID!,
  };

  cached = createGatewayHandler(config);
  return cached;
}
