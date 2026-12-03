import { getSession } from "@/src/server/session";
import { finishPlan } from "@/src/providers/oauth";
import { planBrowserOrigin } from "@/src/providers/plan-config";
import { ProviderError } from "@/src/providers/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const origin = planBrowserOrigin(request.headers.get("host"));
  if (!origin) return new Response("ChatGPT sign-in is unavailable.", { status: 403 });
  const session = await getSession();
  let status = "expired";
  if (session) {
    try {
      const url = new URL("/auth/complete", origin);
      url.search = new URL(request.url).search;
      await finishPlan(session, url);
      status = "connected";
    } catch (error) {
      status = error instanceof ProviderError && ["expired", "denied"].includes(error.reason)
        ? error.reason
        : "failed";
    }
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: new URL("/settings?connection=" + status + "#connections", origin).href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
