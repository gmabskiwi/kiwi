/**
 * Display-currency helpers.
 *
 * All internal accounting is USD. These convert to the user's chosen display
 * currency (GBP by default) plus the USD/ETH/DERP equivalents shown alongside.
 * A missing FX rate produces `unavailable`, not a silent 1:1 substitution.
 */

import { isKnown, type Measured } from "@/lib/domain/provenance";
import {
  formatCurrency,
  usdToDisplay,
  type RateTable,
} from "@/lib/domain/money";
import type { DisplayCurrency } from "@/lib/domain/enums";

export interface CurrencyFormatter {
  currency: DisplayCurrency;
  /** Convert a USD `Measured` into the display currency. */
  convert: (usd: Measured<number>) => Measured<number>;
  /** Format a display-currency number. */
  format: (value: number) => string;
  /** Convert and format in one step, returning "Unavailable" when unknown. */
  render: (usd: Measured<number>) => string;
  /** "£12.34 · $15.60 · Ξ0.0043 · 12,000 DERP" style equivalents line. */
  equivalents: (usd: Measured<number>) => string;
}

export function makeFormatter(
  currency: DisplayCurrency,
  rates: RateTable,
): CurrencyFormatter {
  const convert = (usd: Measured<number>): Measured<number> =>
    usdToDisplay(usd, currency, rates);

  const format = (value: number): string => formatCurrency(value, currency);

  const render = (usd: Measured<number>): string => {
    const converted = convert(usd);
    return isKnown(converted) ? format(converted.value) : "Unavailable";
  };

  const equivalents = (usd: Measured<number>): string => {
    if (!isKnown(usd)) return "Unavailable";
    const parts: string[] = [];
    for (const target of ["GBP", "USD", "ETH", "DERP"] as DisplayCurrency[]) {
      const converted = usdToDisplay(usd, target, rates);
      if (isKnown(converted)) parts.push(formatCurrency(converted.value, target));
    }
    return parts.length > 0 ? parts.join("  ·  ") : "Unavailable";
  };

  return { currency, convert, format, render, equivalents };
}
