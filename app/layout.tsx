import type { Metadata, Viewport } from "next";
import "@fontsource-variable/dm-sans/wght.css";
import "@fontsource-variable/bricolage-grotesque/wght.css";
import "@fontsource-variable/noto-sans-jp/wght.css";
import "./globals.css";
import { getSession } from "@/src/server/session";
import { SiteHeader, LocalWatcher } from "@/components/shell";
import { Notifications } from "@/components/ui/feedback";

export const metadata: Metadata = {
  title: { default: "kotoba · Japanese practice", template: "%s · kotoba" },
  description: "A private space to practise English-to-Japanese translation.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};
export const dynamic = "force-dynamic";
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = (await getSession())?.user;
  return (
    <html lang="en" data-theme={user?.theme || "light"} suppressHydrationWarning>
      <body>
        {!user && (
          <script
            dangerouslySetInnerHTML={{
              __html:
                'try { document.documentElement.dataset.theme = localStorage.getItem("kotoba-appearance") === "dark" ? "dark" : "light" } catch {}',
            }}
          />
        )}
        <a className="skip" href="#main">
          Skip to content
        </a>
        <SiteHeader user={user ?? null} />
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <Notifications />
        {user && <LocalWatcher key={user.id} user={user} />}
      </body>
    </html>
  );
}
