/**
 * Liveness probe for deployment/health checks. Always 200 while the server
 * runs; carries no game state.
 */
export const dynamic = "force-static";

export async function GET(): Promise<Response> {
  return Response.json({ status: "ok" });
}