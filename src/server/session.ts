import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { lookupSession, newSession } from "./accounts";
import { insist } from "../shared/errors";

export function siteOrigin() {
  const url = new URL(process.env.APP_ORIGIN || "http://localhost:3000");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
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
export function checkOrigin(request: Request) {
  insist(request.headers.get("origin") === siteOrigin(), "Unrecognized request origin.", 403);
}
