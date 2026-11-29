import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { lookupSession, newSession } from "./accounts";
import { insist } from "../shared/errors";

const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];

export function siteOrigin() {
  const url = new URL(process.env.APP_ORIGIN || "http://localhost:3000");
  const loopback = loopbackHosts.includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("APP_ORIGIN must use HTTPS outside loopback development.");
  }
  return url.origin;
}
const secure = () => siteOrigin().startsWith("https:");
const cookieName = () => (secure() ? "__Host-kotoba" : "kotoba");
const cookieOptions = () => ({ httpOnly: true, sameSite: "lax" as const, secure: secure(), path: "/" });
export async function getSession() {
  return lookupSession((await cookies()).get(cookieName())?.value);
}
export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/");
  return session.user;
}
export async function signIn(uid: string) {
  const { token, expires } = newSession(uid);
  (await cookies()).set(cookieName(), token, {
    ...cookieOptions(),
    expires: new Date(expires),
  });
}
export async function clearCookie() {
  (await cookies()).set(cookieName(), "", { ...cookieOptions(), maxAge: 0 });
}
export function checkOrigin(request: Request, { loopbackAliases = false } = {}) {
  const origin = request.headers.get("origin");
  const site = new URL(siteOrigin());
  if (loopbackAliases && site.protocol === "http:") {
    const port = site.port ? `:${site.port}` : "";
    const target = request.headers.get("host")?.toLowerCase();
    // Each loopback hostname has its own session and browser storage.
    const sameOrigin = loopbackHosts.some((name) => target === name + port && origin === `http://${target}`);
    insist(sameOrigin, "Unrecognized request origin.", 403);
    return;
  }
  insist(origin === site.origin, "Unrecognized request origin.", 403);
}
