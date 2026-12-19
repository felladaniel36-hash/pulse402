import { getGatewayHandler, MissingEnvError } from "../../../../lib/gateway-instance";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: Params) {
  const { slug } = await params;
  try {
    const handle = getGatewayHandler();
    return await handle(request, slug);
  } catch (err) {
    if (err instanceof MissingEnvError) {
      return Response.json({ error: "Server not configured", message: err.message }, { status: 503 });
    }
    console.error("gateway error:", err);
    return Response.json({ error: "Internal error" }, { status: 500 });
  }
}
