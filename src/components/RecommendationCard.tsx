import * as React from "react";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  type BadgeTone,
} from "@/components/ui/primitives";
import type { Recommendation } from "@/lib/calc/recommend";

const CONFIDENCE_TONE: Record<string, BadgeTone> = {
  HIGH: "good",
  MEDIUM: "warn",
  LOW: "bad",
};

export function RecommendationCard({
  recommendation,
  rank,
  formatMoney,
  primary = false,
}: {
  recommendation: Recommendation;
  rank?: number;
  formatMoney: (usd: number) => string;
  primary?: boolean;
}): React.JSX.Element {
  const { expectedValueUsd } = recommendation;
  return (
    <Card
      className={
        primary ? "border-ore-500/50 bg-gradient-to-b from-ore-500/5 to-transparent" : undefined
      }
    >
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          {rank !== undefined ? (
            <span className="tabular text-[10px] text-terminal-500">#{rank}</span>
          ) : null}
          <CardTitle className={primary ? "text-base text-ore-400" : undefined}>
            {recommendation.label}
          </CardTitle>
          <Badge tone={CONFIDENCE_TONE[recommendation.confidence] ?? "warn"}>
            {recommendation.confidence} confidence
          </Badge>
          <Badge tone="neutral">{recommendation.horizonDays}-day horizon</Badge>
          {recommendation.advisoryOnly ? <Badge tone="info">Advisory</Badge> : null}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-terminal-300">{recommendation.summary}</p>
      </CardHeader>

      <CardContent className="space-y-3">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-terminal-500">
            Estimated financial benefit
          </div>
          <div
            className={`tabular text-lg font-semibold ${
              expectedValueUsd === null
                ? "text-bad-500"
                : expectedValueUsd >= 0
                  ? "text-good-500"
                  : "text-bad-500"
            }`}
          >
            {expectedValueUsd === null ? "Not quantifiable" : formatMoney(expectedValueUsd)}
          </div>
        </div>

        <DetailList title="Assumptions" items={recommendation.assumptions} tone="neutral" />
        <DetailList title="Main risks" items={recommendation.risks} tone="warn" />
        <DetailList
          title="What new data would change this"
          items={recommendation.whatWouldChangeThis}
          tone="info"
        />
      </CardContent>
    </Card>
  );
}

function DetailList({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[];
  tone: "neutral" | "warn" | "info";
}): React.JSX.Element | null {
  if (items.length === 0) return null;
  const colour =
    tone === "warn" ? "text-warn-500" : tone === "info" ? "text-info-500" : "text-terminal-500";
  return (
    <div>
      <div className={`text-[10px] uppercase tracking-wider ${colour}`}>{title}</div>
      <ul className="mt-1 space-y-1">
        {items.map((item, index) => (
          <li key={index} className="flex gap-1.5 text-[11px] leading-relaxed text-terminal-400">
            <span aria-hidden className="text-terminal-600">
              ▸
            </span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
