/**
 * Profit and loss.
 *
 * Six accounting concepts are kept strictly apart, because conflating them is
 * how a mining operation convinces itself it is profitable:
 *
 *  1. Historical total investment  — everything ever spent.
 *  2. Marginal mining profitability — is the next day of mining worth it?
 *  3. Realized profit              — DERP actually sold, cash in hand.
 *  4. Unrealized profit            — DERP still held, at an executable price.
 *  5. Liquidation value            — what the NFTs would net if sold.
 *  6. Opportunity cost             — what holding the NFTs costs you.
 *
 * All fiat figures are USD internally; display conversion happens at the edge.
 */

import { toNumber } from "@/lib/domain/money";
import {
  combineMeasured,
  estimated,
  isKnown,
  onchain,
  sumKnown,
  unavailable,
  type Measured,
} from "@/lib/domain/provenance";
import type { TxCategory } from "@/lib/domain/enums";

export interface CostLine {
  category: TxCategory;
  at: Date;
  /** USD at the time it was paid. Unavailable when no historical price existed. */
  usd: Measured<number>;
  /** Is this cost sunk (already spent, unrecoverable)? */
  sunk: boolean;
  label: string;
}

export interface DerpSale {
  at: Date;
  derpAmount: number;
  /** Actual proceeds received, USD. */
  proceedsUsd: Measured<number>;
  /** Swap fee + gas for the sale, USD. */
  feesUsd: Measured<number>;
}

export interface ProfitInputs {
  costLines: CostLine[];
  /** Total DERP ever received from mining. */
  derpEmitted: number;
  /** DERP held right now. */
  derpBalance: number;
  sales: DerpSale[];
  /** Executable price for the CURRENT balance, after slippage. */
  executableDerpProceedsUsd: Measured<number>;
  /** Conservative net NFT liquidation value, USD, across all held NFTs. */
  nftLiquidationUsd: Measured<number>;
  /** Costs still owed but not yet paid. */
  remainingUnpaidCostsUsd?: Measured<number>;
  /** Marginal running costs per day: shift fees, gas, electricity. */
  marginalCostPerDayUsd: Measured<number>;
  /** Gross mining revenue per day at the current price. */
  grossRevenuePerDayUsd: Measured<number>;
  activeMiners: number;
  /** How long the operation has been running, days. */
  operationDays: number;
}

export interface ProfitResult {
  // 1. Historical investment
  totalCapitalDeployedUsd: Measured<number>;
  sunkCostsUsd: Measured<number>;
  costsByCategory: { category: TxCategory; usd: Measured<number>; label: string }[];
  /** Cost lines whose historical price could not be resolved. */
  unpricedCostCount: number;

  // 2. Marginal
  netProfitPerDayUsd: Measured<number>;
  netProfitPerMinerPerDayUsd: Measured<number>;
  netProfitPerMinerHourUsd: Measured<number>;
  marginallyProfitable: boolean | null;

  // 3. Realized
  realizedProceedsUsd: Measured<number>;
  realizedProfitUsd: Measured<number>;
  derpSoldAmount: number;

  // 4. Unrealized
  derpInventoryValueUsd: Measured<number>;
  unrealizedProfitUsd: Measured<number>;

  // 5/6. Position
  nftLiquidationUsd: Measured<number>;
  netPositionUsd: Measured<number>;
  returnOnDeployedCapital: Measured<number>;
  annualizedReturn: Measured<number>;
  annualizedReturnReliable: boolean;
  percentCapitalRecovered: Measured<number>;
  /** Share of total profit coming from DERP rather than NFT appreciation. */
  profitShareFromDerp: Measured<number>;
  warnings: string[];
}

/**
 * Allocate cost basis to sold DERP.
 *
 * Mined DERP has no purchase cost — its cost basis is the mining cost incurred
 * to produce it. We spread total capital deployed across total DERP emitted,
 * so selling half the DERP carries half the production cost.
 */
export function derpCostBasisPerToken(
  totalCapitalUsd: Measured<number>,
  derpEmitted: number,
): Measured<number> {
  if (!isKnown(totalCapitalUsd)) {
    return unavailable<number>(
      "Total capital deployed is unknown, so a cost basis cannot be allocated to each DERP.",
    );
  }
  if (derpEmitted <= 0) {
    return unavailable<number>("No DERP has been emitted, so there is nothing to allocate cost to.");
  }
  return estimated(
    totalCapitalUsd.value / derpEmitted,
    "MEDIUM",
    `${totalCapitalUsd.value.toFixed(2)} USD of production cost spread across ${derpEmitted.toLocaleString()} DERP emitted.`,
  );
}

export function computeProfit(input: ProfitInputs): ProfitResult {
  const warnings: string[] = [];

  // --- 1. Historical investment -------------------------------------------
  const pricedLines = input.costLines.filter((line) => isKnown(line.usd));
  const unpricedCostCount = input.costLines.length - pricedLines.length;
  if (unpricedCostCount > 0) {
    warnings.push(
      `${unpricedCostCount} cost line(s) have no historical price and are EXCLUDED from total capital deployed. The true investment is higher than shown.`,
    );
  }

  const capitalTotals = sumKnown(input.costLines.map((line) => line.usd));
  const totalCapitalDeployedUsd = capitalTotals.total;

  const sunkTotals = sumKnown(
    input.costLines.filter((line) => line.sunk).map((line) => line.usd),
  );

  const byCategory = new Map<TxCategory, { usd: Measured<number>[]; label: string }>();
  for (const line of input.costLines) {
    const bucket = byCategory.get(line.category);
    if (bucket) bucket.usd.push(line.usd);
    else byCategory.set(line.category, { usd: [line.usd], label: line.label });
  }
  const costsByCategory = [...byCategory.entries()]
    .map(([category, bucket]) => ({
      category,
      usd: sumKnown(bucket.usd).total,
      label: bucket.label,
    }))
    .sort((a, b) => (b.usd.value ?? 0) - (a.usd.value ?? 0));

  // --- 3. Realized ---------------------------------------------------------
  const derpSoldAmount = input.sales.reduce((sum, sale) => sum + sale.derpAmount, 0);
  const proceedsTotals = sumKnown(input.sales.map((sale) => sale.proceedsUsd));
  const feeTotals = sumKnown(input.sales.map((sale) => sale.feesUsd));

  const realizedProceedsUsd: Measured<number> =
    input.sales.length === 0
      ? onchain(0, undefined, "No DERP sales have been recorded, so nothing has been realised yet.")
      : proceedsTotals.total;

  const costPerDerp = derpCostBasisPerToken(totalCapitalDeployedUsd, input.derpEmitted);
  const realizedProfitUsd: Measured<number> =
    input.sales.length === 0
      ? onchain(0, undefined, "No sales, so realised profit is exactly zero.")
      : isKnown(realizedProceedsUsd) && isKnown(costPerDerp) && isKnown(feeTotals.total)
        ? estimated(
            realizedProceedsUsd.value - costPerDerp.value * derpSoldAmount - feeTotals.total.value,
            "MEDIUM",
            `Proceeds less the allocated production cost of the ${derpSoldAmount.toLocaleString()} DERP sold, less sale fees and gas.`,
          )
        : unavailable<number>(
            "Realised profit needs sale proceeds, an allocated cost basis and sale fees. At least one is unavailable.",
          );

  // --- 4. Unrealized -------------------------------------------------------
  const derpInventoryValueUsd = input.executableDerpProceedsUsd;
  const unrealizedProfitUsd: Measured<number> =
    isKnown(derpInventoryValueUsd) && isKnown(costPerDerp)
      ? estimated(
          derpInventoryValueUsd.value - costPerDerp.value * input.derpBalance,
          "LOW",
          `Executable value of the ${input.derpBalance.toLocaleString()} DERP held, less its allocated production cost. Uses a slippage-adjusted price, not spot.`,
        )
      : unavailable<number>(
          "Unrealised profit needs an executable DERP value and an allocated cost basis.",
        );

  // --- 2. Marginal profitability ------------------------------------------
  const netProfitPerDayUsd = combineMeasured(
    [input.grossRevenuePerDayUsd, input.marginalCostPerDayUsd],
    ([revenue, cost]) => (revenue as number) - (cost as number),
    "Gross mining revenue per day less the marginal cost of running (shift fees, gas, electricity). Sunk activation and NFT costs are correctly excluded.",
  );

  if (!isKnown(input.marginalCostPerDayUsd)) {
    warnings.push(
      "Marginal daily cost is unavailable — most often because electricity inputs are missing. Net profit per day cannot be stated honestly until it is supplied.",
    );
  }

  const netProfitPerMinerPerDayUsd: Measured<number> =
    isKnown(netProfitPerDayUsd) && input.activeMiners > 0
      ? estimated(
          netProfitPerDayUsd.value / input.activeMiners,
          netProfitPerDayUsd.confidence,
          `Net daily profit divided across ${input.activeMiners} active miner(s).`,
        )
      : unavailable<number>("Needs a net daily profit and at least one active miner.");

  const netProfitPerMinerHourUsd: Measured<number> = isKnown(netProfitPerMinerPerDayUsd)
    ? estimated(
        netProfitPerMinerPerDayUsd.value / 24,
        netProfitPerMinerPerDayUsd.confidence,
        "Net profit per active miner-hour.",
      )
    : unavailable<number>("Needs net profit per miner per day.");

  // --- 5/6. Net position ---------------------------------------------------
  const positionParts: Measured<number>[] = [
    realizedProceedsUsd,
    derpInventoryValueUsd,
    input.nftLiquidationUsd,
    totalCapitalDeployedUsd,
  ];
  const unpaid = input.remainingUnpaidCostsUsd;

  const netPositionUsd: Measured<number> = positionParts.every(isKnown)
    ? estimated(
        (realizedProceedsUsd.value as number) +
          (derpInventoryValueUsd.value as number) +
          (input.nftLiquidationUsd.value as number) -
          (totalCapitalDeployedUsd.value as number) -
          (unpaid && isKnown(unpaid) ? unpaid.value : 0),
        "LOW",
        "Realised proceeds + executable DERP value + conservative NFT liquidation value - total capital deployed - remaining unpaid costs.",
      )
    : unavailable<number>(
        `Net position needs realised proceeds, DERP inventory value, NFT liquidation value and total capital deployed. Missing: ${positionParts
          .filter((p) => !isKnown(p))
          .map((p) => p.note ?? "unknown input")
          .join("; ")}`,
      );

  const returnOnDeployedCapital: Measured<number> =
    isKnown(netPositionUsd) &&
    isKnown(totalCapitalDeployedUsd) &&
    totalCapitalDeployedUsd.value > 0
      ? estimated(
          netPositionUsd.value / totalCapitalDeployedUsd.value,
          "LOW",
          `Net position as a fraction of the ${totalCapitalDeployedUsd.value.toFixed(2)} USD deployed.`,
        )
      : unavailable<number>("Needs a net position and a positive capital base.");

  // Annualising a short sample is statistically meaningless — say so loudly.
  const annualizedReturnReliable = input.operationDays >= 90;
  const annualizedReturn: Measured<number> =
    isKnown(returnOnDeployedCapital) && input.operationDays > 0
      ? estimated(
          (1 + returnOnDeployedCapital.value) ** (365 / input.operationDays) - 1,
          "LOW",
          annualizedReturnReliable
            ? `Compounded from ${input.operationDays.toFixed(0)} days of history.`
            : `UNRELIABLE: extrapolated from only ${input.operationDays.toFixed(1)} days. A short sample annualises into a meaningless number — do not act on this figure.`,
        )
      : unavailable<number>("Needs a return on deployed capital and a positive elapsed period.");

  if (!annualizedReturnReliable && isKnown(annualizedReturn)) {
    warnings.push(
      `The annualised return is extrapolated from ${input.operationDays.toFixed(1)} days of data and is not reliable. At least 90 days are needed before it means anything.`,
    );
  }

  const percentCapitalRecovered: Measured<number> =
    isKnown(realizedProceedsUsd) &&
    isKnown(totalCapitalDeployedUsd) &&
    totalCapitalDeployedUsd.value > 0
      ? estimated(
          realizedProceedsUsd.value / totalCapitalDeployedUsd.value,
          "MEDIUM",
          "Cash actually taken out, as a fraction of cash put in. Only realised sales count — unsold DERP is not recovery.",
        )
      : unavailable<number>("Needs realised proceeds and a positive capital base.");

  // Split profit between DERP earnings and NFT value change.
  const profitShareFromDerp: Measured<number> = (() => {
    if (!isKnown(realizedProfitUsd) || !isKnown(unrealizedProfitUsd)) {
      return unavailable<number>(
        "Needs both realised and unrealised DERP profit to attribute the split.",
      );
    }
    const derpProfit = realizedProfitUsd.value + unrealizedProfitUsd.value;
    if (!isKnown(netPositionUsd)) {
      return unavailable<number>("Needs a net position to compare DERP profit against.");
    }
    const total = netPositionUsd.value;
    if (Math.abs(total) < 1e-9) {
      return unavailable<number>("Net position is zero, so the split is undefined.");
    }
    return estimated(
      derpProfit / total,
      "LOW",
      `${derpProfit.toFixed(2)} USD of the ${total.toFixed(2)} USD net position comes from DERP; the remainder is NFT value change.`,
    );
  })();

  return {
    totalCapitalDeployedUsd,
    sunkCostsUsd: sunkTotals.total,
    costsByCategory,
    unpricedCostCount,
    netProfitPerDayUsd,
    netProfitPerMinerPerDayUsd,
    netProfitPerMinerHourUsd,
    marginallyProfitable: isKnown(netProfitPerDayUsd) ? netProfitPerDayUsd.value > 0 : null,
    realizedProceedsUsd,
    realizedProfitUsd,
    derpSoldAmount,
    derpInventoryValueUsd,
    unrealizedProfitUsd,
    nftLiquidationUsd: input.nftLiquidationUsd,
    netPositionUsd,
    returnOnDeployedCapital,
    annualizedReturn,
    annualizedReturnReliable,
    percentCapitalRecovered,
    profitShareFromDerp,
    warnings,
  };
}

/**
 * Gross mining revenue = DERP × a chosen valuation method.
 *
 * `SPOT` values at the current mid price, `EXECUTABLE` at the slippage-adjusted
 * price the user could actually get, and `AT_RECEIPT` at the historical price
 * when each reward landed. They differ a lot, so the choice is explicit.
 */
export type DerpValuationMethod = "SPOT" | "EXECUTABLE" | "AT_RECEIPT";

export function grossMiningRevenue(
  derpAmount: number,
  method: DerpValuationMethod,
  prices: {
    spotUsd: Measured<number>;
    executableUsd: Measured<number>;
    atReceiptUsd: Measured<number>;
  },
): Measured<number> {
  const price =
    method === "SPOT"
      ? prices.spotUsd
      : method === "EXECUTABLE"
        ? prices.executableUsd
        : prices.atReceiptUsd;
  if (!isKnown(price)) {
    return unavailable<number>(
      `Cannot value ${derpAmount.toLocaleString()} DERP: the ${method} price is unavailable. ${price.note ?? ""}`.trim(),
    );
  }
  return estimated(
    derpAmount * price.value,
    price.confidence,
    `${derpAmount.toLocaleString()} DERP valued at the ${method.toLowerCase().replace("_", " ")} price of ${price.value.toPrecision(4)} USD.`,
  );
}

/** Convert a raw DERP balance into a display number. */
export function derpBalanceToNumber(raw: bigint, decimals: number): number {
  return toNumber(raw, decimals);
}
