/**
 * Break-even analysis.
 *
 * Two distinct questions, kept apart because they have different answers:
 *
 *  - MARGINAL break-even: what price/emission makes it worth running the seats
 *    that are ALREADY activated? Activation and purchase costs are sunk here
 *    and must be excluded, or the model will tell you to stop mining a rig
 *    that is genuinely printing free money.
 *
 *  - FULL-RECOVERY break-even: what price/emission recovers everything ever
 *    deployed? Every historical cost belongs in this one.
 */

import { isKnown, estimated, unavailable, type Measured } from "@/lib/domain/provenance";

export interface BreakEvenInputs {
  /** DERP emitted per day across the whole operation. */
  derpPerDay: Measured<number>;
  /**
   * Costs that recur while mining: shift fees, gas, electricity. These are the
   * only costs that belong in the marginal decision.
   */
  marginalCostPerDayUsd: Measured<number>;
  /** Everything already spent. Sunk — excluded from the marginal question. */
  totalCapitalDeployedUsd: Measured<number>;
  /** Current DERP price, for the emission-side calculation. */
  derpPriceUsd: Measured<number>;
  /** Days remaining in the intended horizon, for full recovery. */
  recoveryHorizonDays?: number;
}

export interface BreakEvenResult {
  /**
   * DERP price at which a day of mining exactly covers its marginal cost.
   * Below this, mining an activated seat loses money on the day.
   */
  marginalBreakEvenPriceUsd: Measured<number>;
  /**
   * DERP price at which the operation recovers all capital deployed within the
   * horizon. Always higher than the marginal price.
   */
  fullRecoveryBreakEvenPriceUsd: Measured<number>;
  /** DERP/day needed at today's price to cover marginal costs. */
  marginalBreakEvenEmissionPerDay: Measured<number>;
  /** DERP/day needed at today's price to recover all capital in the horizon. */
  fullRecoveryEmissionPerDay: Measured<number>;
  /** Headroom: how far the price can fall before marginal mining stops paying. */
  priceCushion: Measured<number>;
  explanation: string;
}

export function computeBreakEven(input: BreakEvenInputs): BreakEvenResult {
  const horizonDays = input.recoveryHorizonDays ?? 365;

  const marginalPrice: Measured<number> =
    isKnown(input.derpPerDay) && isKnown(input.marginalCostPerDayUsd)
      ? input.derpPerDay.value > 0
        ? estimated(
            input.marginalCostPerDayUsd.value / input.derpPerDay.value,
            "MEDIUM",
            `Marginal cost of ${input.marginalCostPerDayUsd.value.toFixed(2)} USD/day divided by ${input.derpPerDay.value.toLocaleString(undefined, { maximumFractionDigits: 0 })} DERP/day. Activation and NFT purchase costs are deliberately EXCLUDED — they are sunk and cannot be recovered by stopping.`,
          )
        : unavailable<number>("No DERP is being emitted, so a break-even price is undefined.")
      : unavailable<number>(
          `Cannot compute the marginal break-even price: ${
            !isKnown(input.derpPerDay)
              ? "daily emission is unknown"
              : "marginal daily cost is unknown (electricity may be excluded)"
          }.`,
        );

  const fullPrice: Measured<number> =
    isKnown(input.derpPerDay) &&
    isKnown(input.marginalCostPerDayUsd) &&
    isKnown(input.totalCapitalDeployedUsd)
      ? input.derpPerDay.value > 0
        ? estimated(
            (input.marginalCostPerDayUsd.value +
              input.totalCapitalDeployedUsd.value / horizonDays) /
              input.derpPerDay.value,
            "LOW",
            `Includes amortising ${input.totalCapitalDeployedUsd.value.toFixed(2)} USD of capital deployed over ${horizonDays} days, on top of marginal costs.`,
          )
        : unavailable<number>("No DERP is being emitted.")
      : unavailable<number>(
          "Cannot compute the full-recovery break-even price: total capital deployed or daily emission is unknown.",
        );

  const marginalEmission: Measured<number> =
    isKnown(input.derpPriceUsd) && isKnown(input.marginalCostPerDayUsd)
      ? input.derpPriceUsd.value > 0
        ? estimated(
            input.marginalCostPerDayUsd.value / input.derpPriceUsd.value,
            "MEDIUM",
            `At ${input.derpPriceUsd.value.toPrecision(4)} USD per DERP, this many DERP per day covers the marginal cost of running.`,
          )
        : unavailable<number>("DERP price is zero or negative.")
      : unavailable<number>("Needs both a DERP price and a marginal daily cost.");

  const fullEmission: Measured<number> =
    isKnown(input.derpPriceUsd) &&
    isKnown(input.marginalCostPerDayUsd) &&
    isKnown(input.totalCapitalDeployedUsd)
      ? input.derpPriceUsd.value > 0
        ? estimated(
            (input.marginalCostPerDayUsd.value +
              input.totalCapitalDeployedUsd.value / horizonDays) /
              input.derpPriceUsd.value,
            "LOW",
            `DERP per day needed to also recover all deployed capital within ${horizonDays} days.`,
          )
        : unavailable<number>("DERP price is zero or negative.")
      : unavailable<number>("Needs price, marginal cost and total capital deployed.");

  const cushion: Measured<number> =
    isKnown(marginalPrice) && isKnown(input.derpPriceUsd) && input.derpPriceUsd.value > 0
      ? estimated(
          1 - marginalPrice.value / input.derpPriceUsd.value,
          marginalPrice.confidence,
          `DERP can fall ${((1 - marginalPrice.value / input.derpPriceUsd.value) * 100).toFixed(1)}% before mining an already-activated seat stops covering its running costs.`,
        )
      : unavailable<number>("Needs both a marginal break-even price and a current price.");

  return {
    marginalBreakEvenPriceUsd: marginalPrice,
    fullRecoveryBreakEvenPriceUsd: fullPrice,
    marginalBreakEvenEmissionPerDay: marginalEmission,
    fullRecoveryEmissionPerDay: fullEmission,
    priceCushion: cushion,
    explanation:
      "The marginal figures answer 'should I keep mining seats I have already paid to activate?' and exclude sunk costs. The full-recovery figures answer 'will this operation ever pay back what I put in?' and include every historical cost.",
  };
}

export interface PaybackInputs {
  totalCapitalDeployedUsd: Measured<number>;
  /** Value already realised — DERP actually sold. */
  realizedProceedsUsd: Measured<number>;
  /** Net profit per day going forward. */
  netProfitPerDayUsd: Measured<number>;
}

export interface PaybackResult {
  remainingToRecoverUsd: Measured<number>;
  daysToRecover: Measured<number>;
  recoveredFraction: Measured<number>;
  /** True when the current run-rate never recovers the capital. */
  neverRecovers: boolean | null;
}

export function computePayback(input: PaybackInputs): PaybackResult {
  if (!isKnown(input.totalCapitalDeployedUsd)) {
    const reason = "Total capital deployed is unknown, so payback cannot be measured.";
    return {
      remainingToRecoverUsd: unavailable<number>(reason),
      daysToRecover: unavailable<number>(reason),
      recoveredFraction: unavailable<number>(reason),
      neverRecovers: null,
    };
  }

  const capital = input.totalCapitalDeployedUsd.value;
  const realized = isKnown(input.realizedProceedsUsd) ? input.realizedProceedsUsd.value : null;

  const remaining: Measured<number> =
    realized === null
      ? unavailable<number>(
          "Realised proceeds are unknown (no DERP sales have been priced), so the amount still to recover cannot be computed.",
        )
      : estimated(
          Math.max(0, capital - realized),
          "MEDIUM",
          `${capital.toFixed(2)} USD deployed less ${realized.toFixed(2)} USD already realised.`,
        );

  const recoveredFraction: Measured<number> =
    realized === null || capital <= 0
      ? unavailable<number>("Needs both capital deployed and realised proceeds.")
      : estimated(
          Math.min(1, realized / capital),
          "MEDIUM",
          `${((realized / capital) * 100).toFixed(1)}% of deployed capital has been turned back into cash.`,
        );

  if (!isKnown(input.netProfitPerDayUsd) || !isKnown(remaining)) {
    return {
      remainingToRecoverUsd: remaining,
      daysToRecover: unavailable<number>(
        "Needs both an amount still to recover and a reliable net profit per day.",
      ),
      recoveredFraction,
      neverRecovers: null,
    };
  }

  const perDay = input.netProfitPerDayUsd.value;
  if (perDay <= 0) {
    return {
      remainingToRecoverUsd: remaining,
      daysToRecover: unavailable<number>(
        "Net profit per day is zero or negative, so at the current run-rate the capital is never recovered.",
      ),
      recoveredFraction,
      neverRecovers: true,
    };
  }

  return {
    remainingToRecoverUsd: remaining,
    daysToRecover: estimated(
      remaining.value / perDay,
      "LOW",
      `Assumes today's net profit of ${perDay.toFixed(2)} USD/day continues unchanged — it will not. Treat this as a best case.`,
    ),
    recoveredFraction,
    neverRecovers: false,
  };
}
