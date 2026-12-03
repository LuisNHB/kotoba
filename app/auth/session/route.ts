import { checkOrigin, signInWithCredentials } from "@/src/server/session";
import { readForm } from "@/src/server/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    checkOrigin(request);
  } catch {
    return new Response("Invalid origin.", { status: 403 });
  }
  let destination = "/";
  let registering = false;
  try {
    const form = await readForm(request);
    const action = form.get("action");
    if (action !== "login" && action !== "register") throw new Error("Invalid sign-in action");
    registering = action === "register";
    await signInWithCredentials(request, action, {
      username: form.get("username"),
      password: form.get("password"),
    });
  } catch {
    destination = registering ? "/?register=1&auth=failed" : "/?auth=failed";
  }
  return new Response(null, {
    status: 303,
    headers: { Location: destination, "Cache-Control": "no-store" },
  });
}
