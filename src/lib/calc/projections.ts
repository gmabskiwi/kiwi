/**
 * Projection engine.
 *
 * Produces conservative / base / optimistic paths rather than a single number.
 * Emissions DECAY in every case, including the optimistic one — a proof-of-work
 * mine with a finite balance and growing competition does not hold its rate
 * indefinitely, and the base case is built to say so.
 *
 * Nothing here is a price prediction. The scenarios are explicitly labelled
 * assumptions the user can edit.
 */

import { isKnown, unavailable, type Measured } from "@/lib/domain/provenance";
import type { ScenarioCase } from "@/lib/domain/enums";

export interface ScenarioAssumptions {
  /** Fractional change in DERP price over the horizon, e.g. -0.5 = halves. */
  derpPriceChange: number;
  /** Daily compounding decay in emissions, e.g. 0.01 = -1%/day. */
  dailyEmissionDecay: number;
  minerCount: number;
  /** Fraction of the day the seats actually mine, 0..1. */
  uptime: number;
  /** Shift/mining fees per miner per day, USD. */
  shiftFeePerMinerDayUsd: number;
  /** Gas per miner per day, USD. */
  gasPerMinerDayUsd: number;
  /** Electricity per day, USD. Null when excluded. */
  electricityPerDayUsd: number | null;
  /** Fractional change in NFT floor over the horizon. */
  nftFloorChange: number;
  /** Extra slippage applied when selling DERP. */
  slippage: number;
}

export const HORIZONS_DAYS = [7, 30, 90, 180, 365] as const;
export type HorizonDays = (typeof HORIZONS_DAYS)[number];

export function defaultAssumptions(
  baseCase: ScenarioCase,
  current: {
    minerCount: number;
    shiftFeePerMinerDayUsd: number;
    gasPerMinerDayUsd: number;
    electricityPerDayUsd: number | null;
  },
): ScenarioAssumptions {
  const shared = {
    minerCount: current.minerCount,
    shiftFeePerMinerDayUsd: current.shiftFeePerMinerDayUsd,
    gasPerMinerDayUsd: current.gasPerMinerDayUsd,
    electricityPerDayUsd: current.electricityPerDayUsd,
  };
  switch (baseCase) {
    case "CONSERVATIVE":
      return {
        ...shared,
        derpPriceChange: -0.6,
        dailyEmissionDecay: 0.02,
        uptime: 0.85,
        nftFloorChange: -0.4,
        slippage: 0.15,
      };
    case "OPTIMISTIC":
      return {
        ...shared,
        derpPriceChange: 0.75,
        dailyEmissionDecay: 0.002,
        uptime: 0.99,
        nftFloorChange: 0.5,
        slippage: 0.02,
      };
    case "BASE":
    default:
      return {
        ...shared,
        derpPriceChange: 0,
        // Even the base case decays. Assuming a flat rate is the mistake.
        dailyEmissionDecay: 0.008,
        uptime: 0.95,
        nftFloorChange: -0.1,
        slippage: 0.05,
      };
  }
}

export interface ProjectionDay {
  day: number;
  derpEmitted: number;
  cumulativeDerp: number;
  derpPriceUsd: number;
  grossRevenueUsd: number;
  costsUsd: number;
  netUsd: number;
  cumulativeNetUsd: number;
}

export interface ProjectionResult {
  scenario: ScenarioCase;
  assumptions: ScenarioAssumptions;
  days: ProjectionDay[];
  byHorizon: Record<
    HorizonDays,
    {
      derpEmitted: number;
      grossRevenueUsd: number;
      netProfitUsd: number;
      cumulativeNetUsd: number;
      derpPriceUsd: number;
    }
  >;
  /** Day on which cumulative net profit first covers capital deployed. */
  paybackDay: number | null;
  note: string;
}

export interface ProjectionInputs {
  /** Today's observed DERP/day for the whole operation. */
  baseDerpPerDay: Measured<number>;
  currentDerpPriceUsd: Measured<number>;
  totalCapitalDeployedUsd: Measured<number>;
  /** DERP already realised as cash, credited toward payback. */
  alreadyRecoveredUsd: number;
  horizonDays?: number;
}

/**
 * Run one scenario day by day.
 *
 * Emission decays geometrically; price moves linearly toward the scenario's
 * end point (a smooth path, explicitly NOT a forecast of the path itself).
 */
export function project(
  input: ProjectionInputs,
  scenario: ScenarioCase,
  assumptions: ScenarioAssumptions,
): ProjectionResult | { unavailable: Measured<never> } {
  if (!isKnown(input.baseDerpPerDay)) {
    return {
      unavailable: unavailable<never>(
        `Cannot project: today's emission rate is unknown. ${input.baseDerpPerDay.note ?? ""}`.trim(),
      ),
    };
  }
  if (!isKnown(input.currentDerpPriceUsd)) {
    return {
      unavailable: unavailable<never>(
        `Cannot project: the DERP price is unknown. ${input.currentDerpPriceUsd.note ?? ""}`.trim(),
      ),
    };
  }

  const horizon = input.horizonDays ?? 365;
  const startPrice = input.currentDerpPriceUsd.value;
  const endPrice = startPrice * (1 + assumptions.derpPriceChange);

  // Scale today's rate for the scenario's miner count and uptime.
  const perMinerPerDay =
    assumptions.minerCount > 0 ? input.baseDerpPerDay.value / assumptions.minerCount : 0;

  const days: ProjectionDay[] = [];
  let cumulativeDerp = 0;
  let cumulativeNet = 0;
  let paybackDay: number | null = null;
  const capital = isKnown(input.totalCapitalDeployedUsd)
    ? input.totalCapitalDeployedUsd.value
    : null;

  for (let day = 1; day <= horizon; day += 1) {
    const decayFactor = (1 - assumptions.dailyEmissionDecay) ** day;
    const derpEmitted =
      perMinerPerDay * assumptions.minerCount * assumptions.uptime * decayFactor;
    cumulativeDerp += derpEmitted;

    const price = startPrice + ((endPrice - startPrice) * day) / horizon;
    // Revenue is booked at a slippage-adjusted price, not spot.
    const grossRevenue = derpEmitted * price * (1 - assumptions.slippage);

    const costs =
      assumptions.minerCount *
        (assumptions.shiftFeePerMinerDayUsd + assumptions.gasPerMinerDayUsd) *
        assumptions.uptime +
      (assumptions.electricityPerDayUsd ?? 0);

    const net = grossRevenue - costs;
    cumulativeNet += net;

    if (paybackDay === null && capital !== null && cumulativeNet + input.alreadyRecoveredUsd >= capital) {
      paybackDay = day;
    }

    days.push({
      day,
      derpEmitted,
      cumulativeDerp,
      derpPriceUsd: price,
      grossRevenueUsd: grossRevenue,
      costsUsd: costs,
      netUsd: net,
      cumulativeNetUsd: cumulativeNet,
    });
  }

  const byHorizon = {} as ProjectionResult["byHorizon"];
  for (const h of HORIZONS_DAYS) {
    const slice = days.slice(0, h);
    const last = slice[slice.length - 1];
    byHorizon[h] = {
      derpEmitted: slice.reduce((sum, d) => sum + d.derpEmitted, 0),
      grossRevenueUsd: slice.reduce((sum, d) => sum + d.grossRevenueUsd, 0),
      netProfitUsd: slice.reduce((sum, d) => sum + d.netUsd, 0),
      cumulativeNetUsd: last?.cumulativeNetUsd ?? 0,
      derpPriceUsd: last?.derpPriceUsd ?? startPrice,
    };
  }

  return {
    scenario,
    assumptions,
    days,
    byHorizon,
    paybackDay,
    note:
      assumptions.electricityPerDayUsd === null
        ? "Electricity is EXCLUDED from these costs because it has not been configured. Net figures are therefore optimistic by an unknown amount."
        : "All configured costs are included.",
  };
}

/** Run all three scenarios at once. */
export function projectAllScenarios(
  input: ProjectionInputs,
  current: {
    minerCount: number;
    shiftFeePerMinerDayUsd: number;
    gasPerMinerDayUsd: number;
    electricityPerDayUsd: number | null;
  },
  overrides?: Partial<Record<ScenarioCase, Partial<ScenarioAssumptions>>>,
): Record<ScenarioCase, ProjectionResult | { unavailable: Measured<never> }> {
  const cases: ScenarioCase[] = ["CONSERVATIVE", "BASE", "OPTIMISTIC"];
  const result = {} as Record<ScenarioCase, ProjectionResult | { unavailable: Measured<never> }>;
  for (const scenario of cases) {
    const assumptions = {
      ...defaultAssumptions(scenario, current),
      ...(overrides?.[scenario] ?? {}),
    };
    result[scenario] = project(input, scenario, assumptions);
  }
  return result;
}

export function isProjection(
  value: ProjectionResult | { unavailable: Measured<never> },
): value is ProjectionResult {
  return "days" in value;
}

/**
 * Sensitivity grid: net profit over a horizon across a range of DERP prices
 * and emission-decay rates. Drives the "profit under different assumptions"
 * charts, which exist so the user sees a surface rather than a point estimate.
 */
export function sensitivityGrid(
  input: ProjectionInputs,
  baseAssumptions: ScenarioAssumptions,
  opts: {
    priceMultipliers?: number[];
    decayRates?: number[];
    horizonDays?: HorizonDays;
  } = {},
): { priceMultiplier: number; decayRate: number; netProfitUsd: number }[] {
  const priceMultipliers = opts.priceMultipliers ?? [0.25, 0.5, 0.75, 1, 1.5, 2, 3];
  const decayRates = opts.decayRates ?? [0, 0.005, 0.01, 0.02, 0.04];
  const horizon = opts.horizonDays ?? 90;

  const grid: { priceMultiplier: number; decayRate: number; netProfitUsd: number }[] = [];
  for (const priceMultiplier of priceMultipliers) {
    for (const decayRate of decayRates) {
      const result = project({ ...input, horizonDays: horizon }, "BASE", {
        ...baseAssumptions,
        derpPriceChange: priceMultiplier - 1,
        dailyEmissionDecay: decayRate,
      });
      grid.push({
        priceMultiplier,
        decayRate,
        netProfitUsd: isProjection(result) ? (result.byHorizon[horizon]?.netProfitUsd ?? 0) : 0,
      });
    }
  }
  return grid;
}

/** One-dimensional sweep of net profit against DERP price. */
export function profitVsPrice(
  input: ProjectionInputs,
  assumptions: ScenarioAssumptions,
  horizon: HorizonDays = 90,
): { priceUsd: number; netProfitUsd: number }[] {
  if (!isKnown(input.currentDerpPriceUsd)) return [];
  const spot = input.currentDerpPriceUsd.value;
  return [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 5].map((multiplier) => {
    const result = project({ ...input, horizonDays: horizon }, "BASE", {
      ...assumptions,
      derpPriceChange: multiplier - 1,
    });
    return {
      priceUsd: spot * multiplier,
      netProfitUsd: isProjection(result) ? (result.byHorizon[horizon]?.netProfitUsd ?? 0) : 0,
    };
  });
}
