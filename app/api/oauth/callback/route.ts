import { getSession } from "@/src/server/session";
import { finishPlan } from "@/src/providers/oauth";
import { ProviderError } from "@/src/providers/types";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const site = process.env.APP_ORIGIN || "http://localhost:3000";
  const session = await getSession();
  let status = "expired";
  if (session) {
    try {
      // Next's internal URL can carry a proxy's localhost origin. The registered
      // public origin is authoritative, while path and query come from the request.
      const incoming = new URL(request.url);
      const url = new URL(site);
      url.pathname = incoming.pathname;
      url.search = incoming.search;
      await finishPlan(session, url);
      status = "connected";
    } catch (error) {
      status =
        error instanceof ProviderError && ["expired", "denied"].includes(error.reason)
          ? error.reason
          : "failed";
    }
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: new URL("/settings?connection=" + status, site).toString(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
