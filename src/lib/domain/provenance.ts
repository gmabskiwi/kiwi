/**
 * Provenance wrapper.
 *
 * The whole app is built on one rule: a number is never shown without saying
 * where it came from and how much to trust it. `Measured<T>` carries that
 * metadata, and `unavailable()` is the explicit representation of "we do not
 * know" — which is deliberately NOT the same value as zero.
 */

import type { Confidence, DataSource } from "./enums";

export interface Measured<T> {
  /** The value, or null when the underlying data is genuinely unavailable. */
  value: T | null;
  source: DataSource;
  confidence: Confidence;
  /** When the underlying observation was made. */
  asOf: Date | null;
  /** True when the number is exact (counted) rather than modelled. */
  exact: boolean;
  /** Short plain-English note shown in tooltips. */
  note?: string;
  /** Provider/derivation chain, for the data-quality page. */
  provider?: string;
}

export function measured<T>(
  value: T,
  opts: {
    source: DataSource;
    confidence?: Confidence;
    asOf?: Date | null;
    exact?: boolean;
    note?: string;
    provider?: string;
  },
): Measured<T> {
  return {
    value,
    source: opts.source,
    confidence: opts.confidence ?? "MEDIUM",
    asOf: opts.asOf ?? null,
    exact: opts.exact ?? opts.source === "ONCHAIN",
    ...(opts.note !== undefined ? { note: opts.note } : {}),
    ...(opts.provider !== undefined ? { provider: opts.provider } : {}),
  };
}

/** Exact count/sum taken straight from chain data. */
export function onchain<T>(value: T, asOf?: Date, note?: string): Measured<T> {
  return measured(value, {
    source: "ONCHAIN",
    confidence: "HIGH",
    asOf: asOf ?? null,
    exact: true,
    ...(note !== undefined ? { note } : {}),
  });
}

/** Read off a manual dashboard snapshot. */
export function dashboard<T>(value: T, asOf?: Date, note?: string): Measured<T> {
  return measured(value, {
    source: "DASHBOARD",
    confidence: "MEDIUM",
    asOf: asOf ?? null,
    exact: true,
    ...(note !== undefined ? { note } : {}),
  });
}

/** Modelled/derived by this app. */
export function estimated<T>(
  value: T,
  confidence: Confidence = "MEDIUM",
  note?: string,
): Measured<T> {
  return measured(value, {
    source: "ESTIMATED",
    confidence,
    exact: false,
    ...(note !== undefined ? { note } : {}),
  });
}

/** Typed in by the user. */
export function userSupplied<T>(value: T, note?: string): Measured<T> {
  return measured(value, {
    source: "USER",
    confidence: "MEDIUM",
    exact: true,
    ...(note !== undefined ? { note } : {}),
  });
}

/**
 * The explicit "we do not know" value.
 *
 * Critically this is NOT zero. Downstream arithmetic must use `isKnown()` and
 * propagate unavailability rather than defaulting, so a missing price feed can
 * never masquerade as a free transaction or a worthless token.
 */
export function unavailable<T>(reason: string, provider?: string): Measured<T> {
  return {
    value: null,
    source: "UNAVAILABLE",
    confidence: "LOW",
    asOf: null,
    exact: false,
    note: reason,
    ...(provider !== undefined ? { provider } : {}),
  };
}

export function isKnown<T>(m: Measured<T>): m is Measured<T> & { value: T } {
  return m.value !== null && m.source !== "UNAVAILABLE";
}

/** Lowest confidence wins — a chain is only as strong as its weakest link. */
export function combineConfidence(...levels: Confidence[]): Confidence {
  if (levels.length === 0) return "LOW";
  if (levels.includes("LOW")) return "LOW";
  if (levels.includes("MEDIUM")) return "MEDIUM";
  return "HIGH";
}

/** Weakest source wins, so one estimate taints a sum of exact values. */
export function combineSource(...sources: DataSource[]): DataSource {
  if (sources.includes("UNAVAILABLE")) return "UNAVAILABLE";
  if (sources.includes("ESTIMATED")) return "ESTIMATED";
  if (sources.includes("USER")) return "USER";
  if (sources.includes("DASHBOARD")) return "DASHBOARD";
  return "ONCHAIN";
}

/**
 * Map over a Measured value, propagating unavailability.
 */
export function mapMeasured<A, B>(
  m: Measured<A>,
  fn: (a: A) => B,
): Measured<B> {
  if (!isKnown(m)) return { ...m, value: null } as Measured<B>;
  return { ...m, value: fn(m.value) };
}

/**
 * Combine several Measured numbers. If ANY input is unavailable the result is
 * unavailable — this is what stops a missing feed from silently becoming 0.
 */
export function combineMeasured<T>(
  parts: Measured<number>[],
  fn: (values: number[]) => T,
  note?: string,
): Measured<T> {
  const missing = parts.filter((p) => !isKnown(p));
  if (missing.length > 0) {
    const reasons = missing
      .map((m) => m.note ?? "unavailable input")
      .filter((v, i, a) => a.indexOf(v) === i)
      .join("; ");
    return unavailable<T>(reasons || "one or more inputs unavailable");
  }
  const values = parts.map((p) => p.value as number);
  return {
    value: fn(values),
    source: combineSource(...parts.map((p) => p.source)),
    confidence: combineConfidence(...parts.map((p) => p.confidence)),
    asOf: parts.reduce<Date | null>(
      (oldest, p) =>
        p.asOf === null ? oldest : oldest === null || p.asOf < oldest ? p.asOf : oldest,
      null,
    ),
    exact: parts.every((p) => p.exact),
    ...(note !== undefined ? { note } : {}),
  };
}

/** Sum of Measured numbers, unavailable if any part is unavailable. */
export function sumMeasured(
  parts: Measured<number>[],
  note?: string,
): Measured<number> {
  if (parts.length === 0) return measured(0, { source: "ONCHAIN", confidence: "HIGH", exact: true });
  return combineMeasured(parts, (vs) => vs.reduce((a, b) => a + b, 0), note);
}

/**
 * Sum only what is known, and report how many inputs were skipped. Use where a
 * partial total is genuinely more useful than nothing — the caller MUST show
 * `missingCount` to the user so the total is not mistaken for complete.
 */
export function sumKnown(parts: Measured<number>[]): {
  total: Measured<number>;
  missingCount: number;
} {
  const known = parts.filter(isKnown);
  const missingCount = parts.length - known.length;
  const total = measured(
    known.reduce((a, p) => a + p.value, 0),
    {
      source: known.length ? combineSource(...known.map((p) => p.source)) : "UNAVAILABLE",
      confidence:
        missingCount > 0 ? "LOW" : combineConfidence(...known.map((p) => p.confidence)),
      exact: missingCount === 0 && known.every((p) => p.exact),
      ...(missingCount > 0
        ? { note: `${missingCount} input(s) unavailable and excluded from this total` }
        : {}),
    },
  );
  return { total, missingCount };
}
