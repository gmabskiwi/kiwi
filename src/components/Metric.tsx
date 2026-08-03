/**
 * Renders a `Measured<number>` with its provenance attached.
 *
 * This is the component that makes the app's core promise visible: every
 * number states its source, its confidence, whether it is exact or modelled,
 * and — when it is unavailable — why. An unavailable metric renders as
 * "Unavailable" with the reason, never as "0".
 */

import * as React from "react";
import { Badge, InfoTip, type BadgeTone } from "@/components/ui/primitives";
import { DATA_SOURCE_LABELS, type Confidence, type DataSource } from "@/lib/domain/enums";
import { isKnown, type Measured } from "@/lib/domain/provenance";
import { cn, formatRelative } from "@/lib/utils";

const SOURCE_TONE: Record<DataSource, BadgeTone> = {
  ONCHAIN: "good",
  DASHBOARD: "info",
  ESTIMATED: "warn",
  USER: "ore",
  UNAVAILABLE: "bad",
};

const CONFIDENCE_TONE: Record<Confidence, BadgeTone> = {
  HIGH: "good",
  MEDIUM: "warn",
  LOW: "bad",
};

export function SourceBadge({ source }: { source: DataSource }): React.JSX.Element {
  return <Badge tone={SOURCE_TONE[source]}>{DATA_SOURCE_LABELS[source]}</Badge>;
}

export function ConfidenceBadge({ level }: { level: Confidence }): React.JSX.Element {
  return <Badge tone={CONFIDENCE_TONE[level]}>{level} confidence</Badge>;
}

export interface MetricProps {
  label: string;
  metric: Measured<number>;
  /** Turns the raw number into display text. */
  format: (value: number) => string;
  /** Plain-English explanation of what the metric means. */
  help: string;
  size?: "sm" | "md" | "lg";
  /** Colour the value by sign. */
  signed?: boolean;
  className?: string;
}

export function Metric({
  label,
  metric,
  format,
  help,
  size = "md",
  signed = false,
  className,
}: MetricProps): React.JSX.Element {
  const known = isKnown(metric);
  const sizeClass =
    size === "lg" ? "text-2xl" : size === "sm" ? "text-sm" : "text-lg";

  const signClass =
    signed && known
      ? metric.value > 0
        ? "text-good-500"
        : metric.value < 0
          ? "text-bad-500"
          : "text-terminal-200"
      : "text-terminal-100";

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex items-center text-[10px] font-medium uppercase tracking-wider text-terminal-400">
        {label}
        <InfoTip text={help} />
      </div>

      {known ? (
        <div className={cn("tabular font-semibold", sizeClass, signClass)}>
          {format(metric.value)}
        </div>
      ) : (
        <div className={cn("font-semibold text-bad-500", size === "lg" ? "text-lg" : "text-sm")}>
          Unavailable
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        <SourceBadge source={metric.source} />
        {known ? <ConfidenceBadge level={metric.confidence} /> : null}
        {known && metric.exact ? <Badge tone="neutral">Exact</Badge> : null}
        {known && !metric.exact ? <Badge tone="neutral">Modelled</Badge> : null}
        {metric.asOf ? (
          <span className="text-[10px] text-terminal-500">{formatRelative(metric.asOf)}</span>
        ) : null}
      </div>

      {metric.note ? (
        <p className="text-[10px] leading-relaxed text-terminal-500">{metric.note}</p>
      ) : null}
    </div>
  );
}

/** Compact inline variant for table cells. */
export function InlineMetric({
  metric,
  format,
}: {
  metric: Measured<number>;
  format: (value: number) => string;
}): React.JSX.Element {
  if (!isKnown(metric)) {
    return (
      <span
        className="cursor-help text-bad-500"
        title={metric.note ?? "This value is unavailable."}
      >
        Unavailable
      </span>
    );
  }
  return (
    <span className="tabular" title={metric.note ?? ""}>
      {format(metric.value)}
    </span>
  );
}
