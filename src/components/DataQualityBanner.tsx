import * as React from "react";
import { Badge, type BadgeTone } from "@/components/ui/primitives";
import type { DataQualityRow } from "@/lib/analysis/report";

const SEVERITY_TONE: Record<string, BadgeTone> = {
  CRITICAL: "bad",
  WARNING: "warn",
  INFO: "info",
};

/**
 * Standing warnings about what the app does NOT know. Shown at the top of
 * every page that reports money, so a confident-looking number is never read
 * without its caveats.
 */
export function DataQualityBanner({
  issues,
  limit = 4,
}: {
  issues: DataQualityRow[];
  limit?: number;
}): React.JSX.Element | null {
  if (issues.length === 0) return null;

  const ordered = [...issues].sort((a, b) => {
    const rank = (s: string): number => (s === "CRITICAL" ? 0 : s === "WARNING" ? 1 : 2);
    return rank(a.severity) - rank(b.severity);
  });
  const shown = ordered.slice(0, limit);
  const hidden = ordered.length - shown.length;
  const worst = ordered[0]?.severity ?? "INFO";

  return (
    <div
      className={`mb-4 rounded-lg border p-3 ${
        worst === "CRITICAL"
          ? "border-bad-500/40 bg-bad-500/5"
          : "border-warn-500/40 bg-warn-500/5"
      }`}
    >
      <div className="mb-2 flex items-center gap-2">
        <Badge tone={SEVERITY_TONE[worst] ?? "warn"}>Data quality</Badge>
        <span className="text-[11px] font-medium text-terminal-200">
          {ordered.length} unresolved issue{ordered.length === 1 ? "" : "s"} affect the numbers
          below
        </span>
      </div>
      <ul className="space-y-1.5">
        {shown.map((issue) => (
          <li key={`${issue.code}-${issue.message.slice(0, 24)}`} className="flex gap-2">
            <Badge tone={SEVERITY_TONE[issue.severity] ?? "warn"}>
              {issue.code.replace(/_/g, " ")}
            </Badge>
            <span className="text-[11px] leading-relaxed text-terminal-300">{issue.message}</span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <p className="mt-2 text-[10px] text-terminal-500">
          {hidden} more on the Settings &amp; Data Quality page.
        </p>
      ) : null}
    </div>
  );
}
