"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

/**
 * Manual refresh. Triggers a fresh ingestion run server-side, bypassing the
 * provider cache, then revalidates the page. Deliberately manual: the app must
 * not hammer a rate-limited public RPC on every navigation.
 */
export function RefreshButton(): React.JSX.Element {
  const router = useRouter();
  const [state, setState] = React.useState<"idle" | "running" | "done" | "error">("idle");
  const [message, setMessage] = React.useState<string | null>(null);

  async function refresh(): Promise<void> {
    setState("running");
    setMessage(null);
    try {
      const response = await fetch("/api/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const detail =
          typeof payload === "object" && payload !== null && "error" in payload
            ? String((payload as { error: unknown }).error)
            : `HTTP ${response.status}`;
        setState("error");
        setMessage(detail);
        return;
      }
      setState("done");
      const summary =
        typeof payload === "object" && payload !== null && "summary" in payload
          ? String((payload as { summary: unknown }).summary)
          : "Refreshed.";
      setMessage(summary);
      router.refresh();
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => void refresh()}
        disabled={state === "running"}
        className="w-full rounded border border-terminal-600 bg-terminal-800 px-2 py-1.5 text-[11px] font-medium text-terminal-200 transition-colors hover:border-ore-500 hover:text-ore-400 disabled:cursor-wait disabled:opacity-60"
      >
        {state === "running" ? "Refreshing…" : "Refresh chain data"}
      </button>
      {message ? (
        <p
          className={
            state === "error"
              ? "text-[9px] leading-relaxed text-bad-500"
              : "text-[9px] leading-relaxed text-terminal-500"
          }
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
