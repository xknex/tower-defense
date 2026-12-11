/**
 * Liveness endpoint for the Docker healthcheck and external status
 * probes. Returns a plain 200 "ok" and touches nothing — it must stay
 * fast and dependency-free.
 */
export function GET() {
  return new Response("ok\n", {
    headers: { "Content-Type": "text/plain" },
  });
}