import type { Metadata } from "next";
import "./globals.css";
import { Nav } from "@/components/Nav";
import { RefreshButton } from "@/components/RefreshButton";

export const metadata: Metadata = {
  title: "DERP Mining Command Center",
  description:
    "Read-only decision support for a StonkPit DERP mining operation on Robinhood Chain.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return (
    <html lang="en">
      <body className="min-h-screen bg-terminal-950 text-terminal-200">
        <div className="flex min-h-screen">
          <aside className="terminal-grid sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-terminal-800 bg-terminal-900/60 p-3 lg:flex">
            <div className="mb-5 px-2">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 rounded-full bg-ore-500 shadow-[0_0_8px_var(--color-ore-500)]"
                />
                <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-terminal-100">
                  DERP
                </span>
              </div>
              <p className="mt-1 text-[10px] leading-tight tracking-wide text-terminal-500">
                Mining Command Center
              </p>
            </div>

            <Nav />

            <div className="mt-auto space-y-2 px-2 pt-4">
              <RefreshButton />
              <p className="text-[9px] leading-relaxed text-terminal-600">
                Read-only. This app never asks for a seed phrase, private key,
                signature or wallet connection, and cannot send transactions.
              </p>
            </div>
          </aside>

          <main className="min-w-0 flex-1 p-4 lg:p-6">
            <div className="mx-auto max-w-[1500px]">{children}</div>
          </main>
        </div>
      </body>
    </html>
  );
}
