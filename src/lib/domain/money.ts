/**
 * Exact base-unit arithmetic plus currency conversion.
 *
 * Chain amounts are bigint base units everywhere internally; conversion to a
 * JS number happens only at the display/estimate boundary. Fiat conversion
 * always goes through a `RateTable` whose missing entries produce
 * `unavailable()` rather than zero.
 */

import { isKnown, measured, unavailable, type Measured } from "./provenance";
import type { DisplayCurrency } from "./enums";

export const WEI_PER_ETH = 10n ** 18n;

/** Parse a decimal string into base units without floating point error. */
export function parseUnits(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  if (!/^-?\d*\.?\d*$/.test(trimmed) || trimmed === "" || trimmed === ".") {
    throw new Error(`Not a decimal number: ${value}`);
  }
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const paddedFraction = fraction.padEnd(decimals, "0").slice(0, decimals);
  const combined = `${whole}${paddedFraction}` || "0";
  const result = BigInt(combined === "" ? "0" : combined);
  return negative ? -result : result;
}

/** Format base units as a decimal string (exact, no rounding loss). */
export function formatUnits(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = abs % base;
  const fractionStr = fraction.toString().padStart(decimals, "0").replace(/0+$/, "");
  const body = fractionStr ? `${whole}.${fractionStr}` : whole.toString();
  return negative ? `-${body}` : body;
}

/**
 * Base units -> JS number. Lossy for very large values, so this is only used
 * at the presentation/estimation boundary, never for accounting identities.
 */
export function toNumber(value: bigint, decimals: number): number {
  return Number(formatUnits(value, decimals));
}

export function safeBigInt(value: string | null | undefined): bigint {
  if (value === null || value === undefined || value === "") return 0n;
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

/** Multiply base units by a float ratio (e.g. an allocation share). */
export function mulRatio(value: bigint, ratio: number): bigint {
  if (!Number.isFinite(ratio)) throw new Error(`Ratio must be finite: ${ratio}`);
  const PRECISION = 1_000_000_000n;
  const scaled = BigInt(Math.round(ratio * Number(PRECISION)));
  return (value * scaled) / PRECISION;
}

/**
 * Split `total` into `count` parts that sum EXACTLY back to `total`.
 * The remainder is spread one base unit at a time over the first parts, so a
 * bulk NFT purchase never loses or invents a wei during allocation.
 */
export function splitEqually(total: bigint, count: number): bigint[] {
  if (count <= 0) throw new Error("count must be positive");
  const n = BigInt(count);
  const base = total / n;
  const remainder = total - base * n;
  const sign = remainder < 0n ? -1n : 1n;
  const absRemainder = remainder < 0n ? -remainder : remainder;
  return Array.from({ length: count }, (_, i) =>
    BigInt(i) < absRemainder ? base + sign : base,
  );
}

/**
 * Split `total` by arbitrary weights, exactly. Largest-remainder method so the
 * parts still sum to `total`.
 */
export function splitByWeights(total: bigint, weights: number[]): bigint[] {
  if (weights.length === 0) throw new Error("weights must not be empty");
  if (weights.some((w) => w < 0)) throw new Error("weights must be non-negative");
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return splitEqually(total, weights.length);

  const raw = weights.map((w) => (total * BigInt(Math.round((w / sum) * 1e9))) / 1_000_000_000n);
  let allocated = raw.reduce((a, b) => a + b, 0n);
  const parts = [...raw];
  // Distribute the rounding remainder to the largest weights first.
  const order = weights
    .map((w, i) => ({ w, i }))
    .sort((a, b) => b.w - a.w)
    .map((x) => x.i);
  let idx = 0;
  while (allocated !== total && order.length > 0) {
    const step = allocated < total ? 1n : -1n;
    const target = order[idx % order.length] as number;
    parts[target] = (parts[target] as bigint) + step;
    allocated += step;
    idx += 1;
    if (idx > order.length * 1000) break; // defensive
  }
  return parts;
}

// ---------------------------------------------------------------------------
// Currency conversion
// ---------------------------------------------------------------------------

export interface RateTable {
  /** USD per 1 ETH. */
  ethUsd: Measured<number>;
  /** USD per 1 APE. */
  apeUsd: Measured<number>;
  /** USD per 1 DERP. */
  derpUsd: Measured<number>;
  /** USD per 1 GBP (i.e. GBP/USD quote). */
  gbpUsd: Measured<number>;
}

export type NativeSymbol = "ETH" | "APE";

/** Convert a native gas amount (wei-style base units) into USD. */
export function nativeToUsd(
  amountRaw: bigint,
  symbol: NativeSymbol,
  rates: RateTable,
  decimals = 18,
): Measured<number> {
  const rate = symbol === "ETH" ? rates.ethUsd : rates.apeUsd;
  if (!isKnown(rate)) {
    return unavailable(
      `${symbol}/USD price unavailable — cannot value ${formatUnits(amountRaw, decimals)} ${symbol}`,
      rate.provider,
    );
  }
  return measured(toNumber(amountRaw, decimals) * rate.value, {
    source: rate.source === "USER" ? "USER" : "ESTIMATED",
    confidence: rate.confidence,
    asOf: rate.asOf,
    exact: false,
    note: `${formatUnits(amountRaw, decimals)} ${symbol} at ${rate.value.toPrecision(6)} USD`,
    ...(rate.provider !== undefined ? { provider: rate.provider } : {}),
  });
}

/** Convert USD into the chosen display currency. */
export function usdToDisplay(
  usd: Measured<number>,
  currency: DisplayCurrency,
  rates: RateTable,
): Measured<number> {
  if (!isKnown(usd)) return usd;
  if (currency === "USD") return usd;

  const rate =
    currency === "GBP" ? rates.gbpUsd : currency === "ETH" ? rates.ethUsd : rates.derpUsd;

  if (!isKnown(rate)) {
    return unavailable(
      `${currency}/USD rate unavailable — cannot display in ${currency}`,
      rate.provider,
    );
  }
  if (rate.value === 0) {
    return unavailable(`${currency}/USD rate reported as zero — refusing to divide`);
  }
  return measured(usd.value / rate.value, {
    source: "ESTIMATED",
    confidence: rate.confidence === "HIGH" ? usd.confidence : rate.confidence,
    asOf: usd.asOf,
    exact: false,
    ...(usd.note !== undefined ? { note: usd.note } : {}),
  });
}

export const CURRENCY_SYMBOLS: Record<DisplayCurrency, string> = {
  GBP: "£",
  USD: "$",
  ETH: "Ξ",
  DERP: "",
};

export function formatCurrency(
  value: number,
  currency: DisplayCurrency,
  opts: { maximumFractionDigits?: number } = {},
): string {
  const symbol = CURRENCY_SYMBOLS[currency];
  const digits =
    opts.maximumFractionDigits ??
    (currency === "ETH" ? 5 : currency === "DERP" ? 0 : 2);
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString("en-GB", {
    minimumFractionDigits: currency === "DERP" ? 0 : Math.min(2, digits),
    maximumFractionDigits: digits,
  });
  const sign = value < 0 ? "-" : "";
  return currency === "DERP"
    ? `${sign}${formatted} DERP`
    : `${sign}${symbol}${formatted}`;
}

export function formatCompact(value: number): string {
  return Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 2 }).format(
    value,
  );
}
