"use client";

/**
 * Recharts wrappers with a shared dark-terminal theme.
 *
 * All series are plain serializable arrays computed on the server, so these
 * client components stay thin and the analysis never runs in the browser.
 */

import * as React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const AXIS = {
  stroke: "#47596b",
  fontSize: 10,
  tickLine: false,
} as const;

const GRID_COLOR = "#1e2936";

const TOOLTIP_STYLE = {
  contentStyle: {
    background: "#0f151c",
    border: "1px solid #2b3a4a",
    borderRadius: 6,
    fontSize: 11,
    color: "#c8d6e2",
  },
  labelStyle: { color: "#9db2c6", fontSize: 10 },
} as const;

export const CHART_COLORS = {
  ore: "#f5a524",
  good: "#2fbf71",
  bad: "#e5484d",
  info: "#4a9eff",
  muted: "#6b8299",
} as const;


/** Recharts passes loosely-typed values; coerce once, safely. */
function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function EmptyChart({ reason }: { reason: string }): React.JSX.Element {
  return (
    <div className="flex h-full min-h-[180px] items-center justify-center rounded border border-dashed border-terminal-700 px-4">
      <p className="max-w-md text-center text-[11px] leading-relaxed text-terminal-500">
        {reason}
      </p>
    </div>
  );
}

export function EmissionChart({
  data,
  emptyReason,
}: {
  data: { date: string; derp: number }[];
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="emissionFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_COLORS.ore} stopOpacity={0.5} />
            <stop offset="100%" stopColor={CHART_COLORS.ore} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="date" {...AXIS} />
        <YAxis {...AXIS} width={56} />
        <Tooltip {...TOOLTIP_STYLE} formatter={(v: unknown) => [`${num(v).toLocaleString()} DERP`, "Emitted"]} />
        <Area
          type="monotone"
          dataKey="derp"
          stroke={CHART_COLORS.ore}
          strokeWidth={1.5}
          fill="url(#emissionFill)"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function PerSeatChart({
  data,
  emptyReason,
}: {
  data: { date: string; derpPerSeat: number }[];
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="date" {...AXIS} />
        <YAxis {...AXIS} width={56} />
        <Tooltip
          {...TOOLTIP_STYLE}
          formatter={(v: unknown) => [`${num(v).toLocaleString(undefined, { maximumFractionDigits: 1 })} DERP`, "Per seat/day"]}
        />
        <Line
          type="monotone"
          dataKey="derpPerSeat"
          stroke={CHART_COLORS.info}
          strokeWidth={1.5}
          dot={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function GrossVsNetChart({
  data,
  currencyLabel,
  emptyReason,
}: {
  data: { date: string; gross: number; net: number }[];
  currencyLabel: string;
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="date" {...AXIS} />
        <YAxis {...AXIS} width={56} />
        <Tooltip {...TOOLTIP_STYLE} formatter={(v: unknown) => `${currencyLabel}${num(v).toFixed(2)}`} />
        <Legend wrapperStyle={{ fontSize: 10, color: "#9db2c6" }} />
        <Bar dataKey="gross" name="Gross revenue" fill={CHART_COLORS.muted} />
        <Bar dataKey="net" name="Net of costs" fill={CHART_COLORS.ore} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function CumulativeChart({
  data,
  currencyLabel,
  emptyReason,
}: {
  data: { date: string; costUsd: number; revenueUsd: number }[];
  currencyLabel: string;
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="date" {...AXIS} />
        <YAxis {...AXIS} width={64} />
        <Tooltip {...TOOLTIP_STYLE} formatter={(v: unknown) => `${currencyLabel}${num(v).toFixed(2)}`} />
        <Legend wrapperStyle={{ fontSize: 10, color: "#9db2c6" }} />
        <Line
          type="monotone"
          dataKey="costUsd"
          name="Cumulative cost"
          stroke={CHART_COLORS.bad}
          strokeWidth={1.5}
          dot={false}
        />
        <Line
          type="monotone"
          dataKey="revenueUsd"
          name="Cumulative revenue"
          stroke={CHART_COLORS.good}
          strokeWidth={1.5}
          dot={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function ProjectionChart({
  series,
  currencyLabel,
  emptyReason,
}: {
  series: {
    name: string;
    color: string;
    data: { day: number; cumulativeNetUsd: number }[];
  }[];
  currencyLabel: string;
  emptyReason: string;
}): React.JSX.Element {
  if (series.length === 0 || series.every((s) => s.data.length === 0)) {
    return <EmptyChart reason={emptyReason} />;
  }
  // Merge the three scenario paths onto one day axis.
  const days = series[0]?.data.map((d) => d.day) ?? [];
  const merged = days.map((day, index) => {
    const row: Record<string, number> = { day };
    for (const s of series) {
      row[s.name] = s.data[index]?.cumulativeNetUsd ?? 0;
    }
    return row;
  });

  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={merged} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="day" {...AXIS} label={undefined} />
        <YAxis {...AXIS} width={64} />
        <Tooltip
          {...TOOLTIP_STYLE}
          formatter={(v: unknown) => `${currencyLabel}${num(v).toFixed(2)}`}
          labelFormatter={(day: unknown) => `Day ${num(day)}`}
        />
        <Legend wrapperStyle={{ fontSize: 10, color: "#9db2c6" }} />
        <ReferenceLine y={0} stroke="#47596b" strokeDasharray="4 4" />
        {series.map((s) => (
          <Line
            key={s.name}
            type="monotone"
            dataKey={s.name}
            stroke={s.color}
            strokeWidth={1.5}
            dot={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function ProfitVsPriceChart({
  data,
  currencyLabel,
  emptyReason,
}: {
  data: { priceUsd: number; netProfitUsd: number }[];
  currencyLabel: string;
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="priceUsd"
          {...AXIS}
          tickFormatter={(v: unknown) => `$${num(v).toPrecision(2)}`}
        />
        <YAxis {...AXIS} width={64} />
        <Tooltip
          {...TOOLTIP_STYLE}
          formatter={(v: unknown) => `${currencyLabel}${num(v).toFixed(2)}`}
          labelFormatter={(v: unknown) => `DERP at $${num(v).toPrecision(4)}`}
        />
        <ReferenceLine y={0} stroke="#47596b" />
        <Bar dataKey="netProfitUsd" name="90-day net profit">
          {data.map((entry, index) => (
            <Cell
              key={index}
              fill={entry.netProfitUsd >= 0 ? CHART_COLORS.good : CHART_COLORS.bad}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function DecaySensitivityChart({
  data,
  currencyLabel,
  emptyReason,
}: {
  data: { decayRate: number; netProfitUsd: number; priceMultiplier: number }[];
  currencyLabel: string;
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  // Hold price flat and vary decay, so the chart isolates one variable.
  const atSpot = data.filter((d) => d.priceMultiplier === 1);
  const rows = (atSpot.length > 0 ? atSpot : data).map((d) => ({
    decay: `${(d.decayRate * 100).toFixed(1)}%/day`,
    netProfitUsd: d.netProfitUsd,
  }));

  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="decay" {...AXIS} />
        <YAxis {...AXIS} width={64} />
        <Tooltip {...TOOLTIP_STYLE} formatter={(v: unknown) => `${currencyLabel}${num(v).toFixed(2)}`} />
        <ReferenceLine y={0} stroke="#47596b" />
        <Bar dataKey="netProfitUsd" name="90-day net profit">
          {rows.map((entry, index) => (
            <Cell
              key={index}
              fill={entry.netProfitUsd >= 0 ? CHART_COLORS.info : CHART_COLORS.bad}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function CostVsValueChart({
  data,
  currencyLabel,
  emptyReason,
}: {
  data: { tokenId: string; costUsd: number; liquidationUsd: number }[];
  currencyLabel: string;
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="tokenId" {...AXIS} />
        <YAxis {...AXIS} width={64} />
        <Tooltip {...TOOLTIP_STYLE} formatter={(v: unknown) => `${currencyLabel}${num(v).toFixed(2)}`} />
        <Legend wrapperStyle={{ fontSize: 10, color: "#9db2c6" }} />
        <Bar dataKey="costUsd" name="Acquisition cost" fill={CHART_COLORS.muted} />
        <Bar dataKey="liquidationUsd" name="Net liquidation value" fill={CHART_COLORS.ore} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function PaybackChart({
  data,
  currencyLabel,
  capitalUsd,
  emptyReason,
}: {
  data: { day: number; recoveredUsd: number }[];
  currencyLabel: string;
  capitalUsd: number | null;
  emptyReason: string;
}): React.JSX.Element {
  if (data.length === 0) return <EmptyChart reason={emptyReason} />;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="paybackFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_COLORS.good} stopOpacity={0.4} />
            <stop offset="100%" stopColor={CHART_COLORS.good} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="day" {...AXIS} />
        <YAxis {...AXIS} width={64} />
        <Tooltip
          {...TOOLTIP_STYLE}
          formatter={(v: unknown) => `${currencyLabel}${num(v).toFixed(2)}`}
          labelFormatter={(day: unknown) => `Day ${num(day)}`}
        />
        {capitalUsd !== null ? (
          <ReferenceLine
            y={capitalUsd}
            stroke={CHART_COLORS.bad}
            strokeDasharray="4 4"
            label={{ value: "Capital deployed", fill: "#e5484d", fontSize: 9, position: "insideTopLeft" }}
          />
        ) : null}
        <Area
          type="monotone"
          dataKey="recoveredUsd"
          stroke={CHART_COLORS.good}
          strokeWidth={1.5}
          fill="url(#paybackFill)"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
