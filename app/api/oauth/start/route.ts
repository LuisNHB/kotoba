import { checkOrigin, getSession } from "@/src/server/session";
import { startPlan } from "@/src/providers/oauth";

export const runtime = "nodejs";
export async function POST(request: Request) {
  const site = process.env.APP_ORIGIN || "http://localhost:3000";
  try {
    checkOrigin(request);
  } catch {
    return new Response("Invalid origin.", { status: 403 });
  }
  const session = await getSession();
  if (!session) return new Response("Sign in first.", { status: 401 });
  try {
    const data = await request.formData();
    const name = data.get("name");
    const id = data.get("connectionId");
    const url = await startPlan(session, {
      name: typeof name === "string" ? name : undefined,
      connectionId: typeof id === "string" ? id : undefined,
    });
    return new Response(null, {
      status: 303,
      headers: { Location: url.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return Response.redirect(new URL("/settings?connection=unavailable", site), 303);
  }
}
