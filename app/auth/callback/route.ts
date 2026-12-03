import { receivePlanCallback } from "@/src/providers/oauth";
import { planBrowserOrigin, planConfig } from "@/src/providers/plan-config";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const host = request.headers.get("host");
  if (!planBrowserOrigin(host)) {
    return new Response("This ChatGPT callback is unavailable.", { status: 403 });
  }
  const { origin, redirectUri } = planConfig();
  const callback = new URL(redirectUri);
  if (host?.toLowerCase() !== callback.host) {
    return new Response("This ChatGPT callback is unavailable.", { status: 403 });
  }
  let destination: URL;
  try {
    callback.search = new URL(request.url).search;
    destination = receivePlanCallback(callback);
  } catch {
    destination = new URL("/settings?connection=expired#connections", origin);
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: destination.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
