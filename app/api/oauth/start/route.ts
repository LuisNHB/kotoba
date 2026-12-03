import { checkOrigin, getSession } from "@/src/server/session";
import { startPlan } from "@/src/providers/oauth";
import { planBrowserOrigin } from "@/src/providers/plan-config";
import { readForm } from "@/src/server/http";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    checkOrigin(request);
  } catch {
    return new Response("Invalid origin.", { status: 403 });
  }
  const session = await getSession();
  if (!session) return new Response("Sign in first.", { status: 401 });
  const origin = planBrowserOrigin(request.headers.get("host"));
  if (!origin) {
    return new Response("ChatGPT sign-in is unavailable.", { status: 403 });
  }
  try {
    const data = await readForm(request);
    const id = data.get("connectionId");
    const url = await startPlan(session, {
      returnOrigin: origin,
      connectionId: typeof id === "string" ? id : undefined,
    });
    return new Response(null, {
      status: 303,
      headers: { Location: url.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return Response.redirect(new URL("/settings?connection=unavailable#connections", origin), 303);
  }
}
