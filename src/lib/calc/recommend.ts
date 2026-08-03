/**
 * Recommendation engine.
 *
 * Produces a RANKED list of candidate actions with an expected net value,
 * a horizon, a confidence, the assumptions behind it, the risks, and what new
 * data would change the answer.
 *
 * Two rules govern the economics:
 *
 *  1. SUNK COSTS ARE EXCLUDED from "keep going?" decisions. What the NFTs and
 *     activations cost is irrecoverable; it cannot make a profitable next day
 *     of mining unprofitable. It DOES belong in ROI and payback.
 *
 *  2. "REVENUE > GAS" IS NOT PROFITABILITY. Continuing to mine an activated
 *     seat must clear incremental shift fees, incremental gas, incremental
 *     electricity, a token price/liquidity risk haircut, AND the opportunity
 *     cost of holding rather than selling the NFT. A seat that only beats gas
 *     is destroying value.
 */

import type { Confidence, RecommendedAction } from "@/lib/domain/enums";
import { RECOMMENDED_ACTION_LABELS } from "@/lib/domain/enums";
import { isKnown, type Measured } from "@/lib/domain/provenance";

export interface Recommendation {
  action: RecommendedAction;
  label: string;
  /** Expected net value in USD over `horizonDays`. Null when unquantifiable. */
  expectedValueUsd: number | null;
  horizonDays: number;
  confidence: Confidence;
  /** One-line summary shown as the headline. */
  summary: string;
  assumptions: string[];
  risks: string[];
  /** What would sharpen or overturn this call. */
  whatWouldChangeThis: string[];
  /** Excluded from ranking, shown as a warning instead. */
  advisoryOnly?: boolean;
}

export interface RecommendationInputs {
  // --- Marginal economics (sunk costs already excluded) -------------------
  /** Gross revenue per seat per day at an EXECUTABLE price, USD. */
  grossRevenuePerSeatDayUsd: Measured<number>;
  /** Incremental shift/mining fees per seat per day, USD. */
  shiftFeePerSeatDayUsd: Measured<number>;
  /** Incremental gas per seat per day, USD. */
  gasPerSeatDayUsd: Measured<number>;
  /** Incremental electricity per seat per day, USD. Null = excluded. */
  electricityPerSeatDayUsd: Measured<number>;
  /**
   * Haircut for token price and liquidity risk, as a fraction of gross
   * revenue. DERP earned today may not be sellable at today's price.
   */
  tokenRiskHaircut: number;
  /**
   * Opportunity cost of keeping the NFT rather than selling it, USD per seat
   * per day: what the capital tied up in the NFT could earn elsewhere.
   */
  opportunityCostPerSeatDayUsd: Measured<number>;

  // --- Position -----------------------------------------------------------
  activeMiners: number;
  ownedNfts: number;
  panelCapacity: number;
  derpBalance: number;
  /** Executable proceeds if the whole balance were sold now, USD. */
  derpExecutableProceedsUsd: Measured<number>;
  /** Naive spot value of the balance, for contrast. */
  derpSpotValueUsd: Measured<number>;
  totalCapitalDeployedUsd: Measured<number>;
  realizedProceedsUsd: Measured<number>;

  // --- NFT market ---------------------------------------------------------
  /** Conservative net proceeds from selling ONE non-anchor NFT, USD. */
  nftNetProceedsUsd: Measured<number>;
  /** Executable acquisition cost of one more PitBoy, all-in, USD. */
  buyAnotherAllInCostUsd: Measured<number>;
  /** Cost to activate one more seat, USD. */
  activationCostUsd: Measured<number>;
  /** Anchor sale net effect, from analyseAnchorSale. */
  anchorSaleNetEffectUsd: Measured<number>;
  anchorReplacementAvailable: boolean;

  // --- Supply-side --------------------------------------------------------
  /** DERP left in the PitBoy mine. */
  mineRemaining: number | null;
  /** Estimated days until the mine is exhausted at the current rate. */
  mineDaysRemaining: number | null;
  /** Fractional emission decay per day observed recently. */
  observedDailyDecay: number | null;

  // --- Data quality -------------------------------------------------------
  /** Unresolved data-quality issues that should cap confidence. */
  criticalDataGaps: string[];
  /** Days of history behind the estimates. */
  historyDays: number;
}

const DEFAULT_HORIZON = 30;

/**
 * Marginal profit per seat per day, with every incremental cost charged.
 * Returns null when a required input is unavailable — we do not guess.
 */
export function marginalProfitPerSeatDay(
  input: RecommendationInputs,
): { value: number | null; missing: string[]; breakdown: Record<string, number | null> } {
  const missing: string[] = [];
  const pick = (m: Measured<number>, label: string): number | null => {
    if (isKnown(m)) return m.value;
    missing.push(label);
    return null;
  };

  const gross = pick(input.grossRevenuePerSeatDayUsd, "gross revenue per seat per day");
  const shift = pick(input.shiftFeePerSeatDayUsd, "shift/mining fees");
  const gas = pick(input.gasPerSeatDayUsd, "gas per seat per day");
  const electricity = pick(input.electricityPerSeatDayUsd, "electricity (not configured)");
  const opportunity = pick(input.opportunityCostPerSeatDayUsd, "opportunity cost");

  const breakdown = {
    gross,
    riskAdjustedGross: gross === null ? null : gross * (1 - input.tokenRiskHaircut),
    shift,
    gas,
    electricity,
    opportunity,
  };

  if (gross === null || shift === null || gas === null) {
    return { value: null, missing, breakdown };
  }

  // Electricity and opportunity cost are charged when known. When they are
  // not, the result is flagged as an OVERSTATEMENT rather than silently
  // treating them as zero.
  const riskAdjusted = gross * (1 - input.tokenRiskHaircut);
  const value =
    riskAdjusted - shift - gas - (electricity ?? 0) - (opportunity ?? 0);

  return { value, missing, breakdown };
}

/**
 * Build the ranked recommendation list.
 */
export function recommend(input: RecommendationInputs): {
  ranked: Recommendation[];
  advisories: Recommendation[];
  primary: Recommendation | null;
} {
  const recommendations: Recommendation[] = [];
  const advisories: Recommendation[] = [];

  const marginal = marginalProfitPerSeatDay(input);
  const capConfidence = (level: Confidence): Confidence => {
    if (input.criticalDataGaps.length > 0) return "LOW";
    if (input.historyDays < 7) return level === "HIGH" ? "MEDIUM" : "LOW";
    if (marginal.missing.length > 0) return "LOW";
    return level;
  };

  const sharedAssumptions = [
    "Purchase, bridge and activation costs already paid are treated as SUNK and excluded from every continue/stop decision.",
    `A ${(input.tokenRiskHaircut * 100).toFixed(0)}% haircut is applied to DERP revenue for price and liquidity risk.`,
    marginal.missing.length > 0
      ? `EXCLUDED (unavailable, not zero): ${marginal.missing.join(", ")}. Figures below therefore OVERSTATE profitability.`
      : "All incremental costs (shift fees, gas, electricity, opportunity cost) are included.",
  ];

  const sharedRisks = [
    "DERP emissions decay as the mine depletes and competition grows; today's rate is not a forecast.",
    "The DERP price used is slippage-adjusted, but a thin pool can move against you faster than modelled.",
  ];
  if (input.mineDaysRemaining !== null && input.mineDaysRemaining < 180) {
    sharedRisks.push(
      `At the observed depletion rate the PitBoy mine lasts roughly ${input.mineDaysRemaining.toFixed(0)} more days. Projections beyond that are not meaningful.`,
    );
  }

  // -------------------------------------------------------------------------
  // Continue vs pause mining
  // -------------------------------------------------------------------------
  if (marginal.value !== null) {
    const perDayAll = marginal.value * input.activeMiners;
    const horizonValue = perDayAll * DEFAULT_HORIZON;

    if (marginal.value > 0) {
      recommendations.push({
        action: "CONTINUE_MINING_ALL",
        label: RECOMMENDED_ACTION_LABELS.CONTINUE_MINING_ALL,
        expectedValueUsd: horizonValue,
        horizonDays: DEFAULT_HORIZON,
        confidence: capConfidence(marginal.value > perDayAll * 0.2 ? "HIGH" : "MEDIUM"),
        summary: `Each activated seat clears its incremental costs by ${marginal.value.toFixed(2)} USD/day, so running all ${input.activeMiners} is worth about ${horizonValue.toFixed(2)} USD over ${DEFAULT_HORIZON} days.`,
        assumptions: [
          ...sharedAssumptions,
          `Revenue per seat of ${marginal.breakdown.gross?.toFixed(2) ?? "?"} USD/day, risk-adjusted to ${marginal.breakdown.riskAdjustedGross?.toFixed(2) ?? "?"} USD/day.`,
        ],
        risks: [
          ...sharedRisks,
          "This is a marginal call only. It does not mean the operation recovers what was invested.",
        ],
        whatWouldChangeThis: [
          "A second dashboard snapshot, to measure emission decay directly instead of assuming it.",
          "Electricity inputs, if they are still missing.",
          "A material fall in the DERP price or pool liquidity.",
        ],
      });
    } else {
      recommendations.push({
        action: "PAUSE_MINING",
        label: RECOMMENDED_ACTION_LABELS.PAUSE_MINING,
        expectedValueUsd: -horizonValue,
        horizonDays: DEFAULT_HORIZON,
        confidence: capConfidence("MEDIUM"),
        summary: `Each seat LOSES ${Math.abs(marginal.value).toFixed(2)} USD/day after incremental costs. Pausing stops about ${Math.abs(horizonValue).toFixed(2)} USD of bleed over ${DEFAULT_HORIZON} days.`,
        assumptions: sharedAssumptions,
        risks: [
          ...sharedRisks,
          "Pausing does not recover the activation cost already paid, and restarting may cost again if the panel state lapses.",
        ],
        whatWouldChangeThis: [
          "A higher DERP price or deeper liquidity.",
          "Lower shift fees or gas.",
          "Evidence that the negative margin came from a temporary outage rather than the steady state.",
        ],
      });

      recommendations.push({
        action: "MINE_FEWER_SEATS",
        label: RECOMMENDED_ACTION_LABELS.MINE_FEWER_SEATS,
        expectedValueUsd: Math.abs(marginal.value) * Math.floor(input.activeMiners / 2) * DEFAULT_HORIZON,
        horizonDays: DEFAULT_HORIZON,
        confidence: capConfidence("LOW"),
        summary:
          "If fees are largely per-seat, running fewer seats cuts the loss proportionally. Worth testing before pausing entirely.",
        assumptions: [
          ...sharedAssumptions,
          "Assumes shift and gas costs scale with the number of seats rather than being panel-level fixed costs.",
        ],
        risks: [
          "If fees are panel-level rather than per-seat, cutting seats reduces revenue without cutting cost.",
        ],
        whatWouldChangeThis: [
          "Classified shift-fee transactions showing whether the fee scales with seat count.",
        ],
      });
    }
  } else {
    advisories.push({
      action: "CONTINUE_MINING_ALL",
      label: "Cannot assess marginal profitability",
      expectedValueUsd: null,
      horizonDays: DEFAULT_HORIZON,
      confidence: "LOW",
      summary: `Marginal profit per seat cannot be computed. Missing: ${marginal.missing.join(", ")}.`,
      assumptions: [],
      risks: ["Acting on incomplete data is how a losing operation looks profitable."],
      whatWouldChangeThis: marginal.missing.map((m) => `Supply or resolve: ${m}.`),
      advisoryOnly: true,
    });
  }

  // -------------------------------------------------------------------------
  // DERP: sell / hold / recover capital
  // -------------------------------------------------------------------------
  if (isKnown(input.derpExecutableProceedsUsd) && input.derpBalance > 0) {
    const executable = input.derpExecutableProceedsUsd.value;
    const spot = isKnown(input.derpSpotValueUsd) ? input.derpSpotValueUsd.value : null;
    const slippageNote =
      spot !== null && spot > 0
        ? `Selling the whole balance realises about ${executable.toFixed(2)} USD against a naive spot value of ${spot.toFixed(2)} USD — a ${(((spot - executable) / spot) * 100).toFixed(1)}% haircut from price impact and fees.`
        : "Executable proceeds are slippage-adjusted.";

    const stillToRecover =
      isKnown(input.totalCapitalDeployedUsd) && isKnown(input.realizedProceedsUsd)
        ? Math.max(0, input.totalCapitalDeployedUsd.value - input.realizedProceedsUsd.value)
        : null;

    if (stillToRecover !== null && stillToRecover > 0 && executable > 0) {
      const fractionNeeded = Math.min(1, stillToRecover / executable);
      recommendations.push({
        action: "SELL_DERP_TO_RECOVER_CAPITAL",
        label: RECOMMENDED_ACTION_LABELS.SELL_DERP_TO_RECOVER_CAPITAL,
        // Value of de-risking: the capital returned to cash.
        expectedValueUsd: Math.min(executable, stillToRecover),
        horizonDays: 1,
        confidence: capConfidence(fractionNeeded <= 1 ? "MEDIUM" : "LOW"),
        summary:
          fractionNeeded >= 1
            ? `Selling the entire DERP balance realises about ${executable.toFixed(2)} USD, which still falls short of the ${stillToRecover.toFixed(2)} USD outstanding.`
            : `Selling about ${(fractionNeeded * 100).toFixed(0)}% of the DERP balance returns the ${stillToRecover.toFixed(2)} USD still outstanding, putting the operation at zero risk on capital.`,
        assumptions: [slippageNote, "Uses executable proceeds, not spot value."],
        risks: [
          "Selling into a thin pool moves the price against you; the realised figure may be lower still.",
          "If DERP appreciates afterwards, this locks in the lower price.",
        ],
        whatWouldChangeThis: [
          "Deeper pool liquidity would reduce the haircut and the amount that must be sold.",
          "A verified 24-hour volume figure, to judge whether the market can absorb the size.",
        ],
      });
    }

    recommendations.push({
      action: "SELL_DERP_PERCENTAGE",
      label: "Sell 50% of DERP, retain 50%",
      expectedValueUsd: executable * 0.5,
      horizonDays: 1,
      confidence: capConfidence("MEDIUM"),
      summary: `Selling half realises roughly ${(executable * 0.5).toFixed(2)} USD at materially lower price impact than selling the lot, while keeping upside.`,
      assumptions: [slippageNote, "Price impact is superlinear, so two half-sales beat one full sale."],
      risks: ["Retained DERP remains exposed to emission dilution and price decline."],
      whatWouldChangeThis: ["A change in pool depth, which drives the whole trade-off."],
    });

    recommendations.push({
      action: "HOLD_DERP",
      label: RECOMMENDED_ACTION_LABELS.HOLD_DERP,
      // Holding earns nothing by itself; its value is the option on a higher price.
      expectedValueUsd: 0,
      horizonDays: DEFAULT_HORIZON,
      confidence: "LOW",
      summary:
        "Holding is only right if you expect DERP to rise by more than the emission dilution over the same period. It has no independent expected value.",
      assumptions: ["No price forecast is made anywhere in this app."],
      risks: [
        "New emissions dilute the token continuously; holding through issuance is a negative-carry position unless the price rises.",
      ],
      whatWouldChangeThis: [
        "Evidence of demand growth: rising 24h volume, a rising DERP price against a falling emission rate.",
      ],
    });
  }

  // -------------------------------------------------------------------------
  // NFTs: sell non-anchor / anchor / buy another
  // -------------------------------------------------------------------------
  if (isKnown(input.nftNetProceedsUsd) && marginal.value !== null) {
    const proceeds = input.nftNetProceedsUsd.value;
    const keepValue = marginal.value * DEFAULT_HORIZON;
    const sellAdvantage = proceeds - keepValue;

    if (sellAdvantage > 0 && input.ownedNfts > 1) {
      recommendations.push({
        action: "SELL_NON_ANCHOR_PITBOY",
        label: RECOMMENDED_ACTION_LABELS.SELL_NON_ANCHOR_PITBOY,
        expectedValueUsd: sellAdvantage,
        horizonDays: DEFAULT_HORIZON,
        confidence: capConfidence("LOW"),
        summary: `One non-anchor PitBoy nets about ${proceeds.toFixed(2)} USD, against ${keepValue.toFixed(2)} USD of marginal mining profit over ${DEFAULT_HORIZON} days. Selling is ahead by ${sellAdvantage.toFixed(2)} USD.`,
        assumptions: [
          "Net of the 5% creator royalty, marketplace fee and gas.",
          "Assumes the sale actually executes at the quoted bid, not at the floor ask.",
        ],
        risks: [
          "NFT bids can be withdrawn; the quoted proceeds may not be there when you act.",
          "Selling reduces future mining capacity permanently.",
        ],
        whatWouldChangeThis: [
          "A token-specific offer for one of your NFTs.",
          "A materially higher DERP price, which raises the value of keeping the seat.",
        ],
      });
    } else if (input.ownedNfts > 1) {
      recommendations.push({
        action: "DO_NOT_ADD_MINERS",
        label: "Keep the non-anchor PitBoys",
        expectedValueUsd: keepValue - proceeds,
        horizonDays: DEFAULT_HORIZON,
        confidence: capConfidence("LOW"),
        summary: `Mining a seat is worth about ${keepValue.toFixed(2)} USD over ${DEFAULT_HORIZON} days, more than the ${proceeds.toFixed(2)} USD a sale would net.`,
        assumptions: ["Assumes the current marginal rate holds for the horizon, which decay makes optimistic."],
        risks: ["If emissions decay faster than assumed, the sale would have been better."],
        whatWouldChangeThis: ["A rising NFT floor, or a falling DERP price."],
      });
    }
  }

  // The anchor is never economically interchangeable with the other eight.
  advisories.push({
    action: "DO_NOT_SELL_ANCHOR",
    label: RECOMMENDED_ACTION_LABELS.DO_NOT_SELL_ANCHOR,
    expectedValueUsd: isKnown(input.anchorSaleNetEffectUsd)
      ? -input.anchorSaleNetEffectUsd.value
      : null,
    horizonDays: DEFAULT_HORIZON,
    confidence: input.anchorReplacementAvailable ? "MEDIUM" : "HIGH",
    summary: isKnown(input.anchorSaleNetEffectUsd)
      ? input.anchorSaleNetEffectUsd.value < 0
        ? `Selling anchor #2732 nets ${input.anchorSaleNetEffectUsd.value.toFixed(2)} USD once reactivation and downtime are charged — it destroys value.`
        : `Selling anchor #2732 would net ${input.anchorSaleNetEffectUsd.value.toFixed(2)} USD after reactivation and downtime, but the operational risk is severe.`
      : "The cost of an anchor sale cannot be quantified yet, so it should not be attempted.",
    assumptions: [
      "Transferring the anchor deactivates every paid seat; they reactivate only if the anchor returns.",
      input.anchorReplacementAvailable
        ? "Another owned NFT could take over as anchor."
        : "NO replacement anchor was identified among the remaining NFTs.",
    ],
    risks: [
      "Every paid activation is lost at the moment of transfer.",
      "Reactivating nine seats is a fresh capital cost, not a fee.",
      "Mining stops during the changeover.",
    ],
    whatWouldChangeThis: [
      "Confirmation from the protocol that a replacement anchor can be installed without re-paying activations.",
      "An observed activation cost on chain, which would make the reactivation charge measurable.",
    ],
    advisoryOnly: true,
  });

  // Buy another PitBoy.
  if (
    isKnown(input.buyAnotherAllInCostUsd) &&
    isKnown(input.activationCostUsd) &&
    marginal.value !== null
  ) {
    const allIn = input.buyAnotherAllInCostUsd.value + input.activationCostUsd.value;
    const capacityAvailable = input.activeMiners < input.panelCapacity;
    // A new seat dilutes: more of our own miners chase the same mine.
    const dilution = input.activeMiners > 0 ? input.activeMiners / (input.activeMiners + 1) : 1;
    const addedPerDay = marginal.value * dilution;
    const paybackDays = addedPerDay > 0 ? allIn / addedPerDay : null;
    const horizonValue = addedPerDay * DEFAULT_HORIZON - allIn;

    recommendations.push({
      action: capacityAvailable && horizonValue > 0 ? "BUY_AND_ACTIVATE_ANOTHER" : "DO_NOT_ADD_MINERS",
      label:
        capacityAvailable && horizonValue > 0
          ? RECOMMENDED_ACTION_LABELS.BUY_AND_ACTIVATE_ANOTHER
          : RECOMMENDED_ACTION_LABELS.DO_NOT_ADD_MINERS,
      expectedValueUsd: horizonValue,
      horizonDays: DEFAULT_HORIZON,
      confidence: capConfidence("LOW"),
      summary: !capacityAvailable
        ? `The panel shows ${input.activeMiners} of ${input.panelCapacity} seats used, but adding one is not worthwhile at the current margin.`
        : paybackDays === null
          ? "A new seat would not pay back at the current marginal rate."
          : `A new PitBoy costs about ${allIn.toFixed(2)} USD all-in and would add roughly ${addedPerDay.toFixed(2)} USD/day after dilution — payback in about ${paybackDays.toFixed(0)} days.`,
      assumptions: [
        `Total cost includes the executable purchase price, the 5% creator royalty, marketplace fees, gas and a ${input.activationCostUsd.value.toFixed(2)} USD activation.`,
        `Emission dilution is modelled: with ${input.activeMiners + 1} of your own seats competing for the same mine, a new seat adds only ${(dilution * 100).toFixed(0)}% of a current seat's yield.`,
        `Panel shows ${input.activeMiners} of ${input.panelCapacity} seats used.`,
      ],
      risks: [
        "The screenshot shows spare panel capacity, but it is NOT confirmed that an unused seat can be occupied without additional panel-level cost. Verify before buying.",
        "The mine is finite; a longer payback period may outlive the mine itself.",
        input.mineDaysRemaining !== null && paybackDays !== null && paybackDays > input.mineDaysRemaining
          ? `Payback of ${paybackDays.toFixed(0)} days EXCEEDS the estimated ${input.mineDaysRemaining.toFixed(0)} days of mine remaining. The purchase would not repay itself.`
          : "Resale value of the new NFT may be below what you pay for it.",
      ],
      whatWouldChangeThis: [
        "Confirming whether occupying seats 10-16 carries a panel-level cost.",
        "A live executable ask for a PitBoy rather than a floor listing.",
        "A measured emission decay rate from a second snapshot.",
      ],
    });
  }

  const ranked = recommendations
    .filter((r) => !r.advisoryOnly)
    .sort((a, b) => (b.expectedValueUsd ?? -Infinity) - (a.expectedValueUsd ?? -Infinity));

  return {
    ranked,
    advisories,
    primary: ranked[0] ?? advisories[0] ?? null,
  };
}

/**
 * Compare DERP selling strategies under a range of price paths.
 * Deliberately returns a table rather than a winner — the best strategy
 * depends on a price path nobody knows.
 */
export interface SellStrategyResult {
  strategy: string;
  description: string;
  /** Outcome USD keyed by price multiplier at the end of the horizon. */
  outcomesByPriceMultiplier: Record<string, number>;
  bestCase: number;
  worstCase: number;
}

export function compareSellStrategies(opts: {
  derpBalance: number;
  dailyEmission: number;
  spotPriceUsd: number;
  poolLiquidityUsd: number;
  horizonDays: number;
  priceMultipliers?: number[];
  costBasisUsd?: number;
  userFraction?: number;
}): SellStrategyResult[] {
  const multipliers = opts.priceMultipliers ?? [0.25, 0.5, 1, 2, 4];
  const feeRate = 0.003;

  // Constant-product proceeds for a single sale of `notional` USD.
  const proceedsFor = (notionalUsd: number): number =>
    opts.poolLiquidityUsd <= 0
      ? 0
      : (notionalUsd / (1 + (2 * notionalUsd) / opts.poolLiquidityUsd)) * (1 - feeRate);

  const priceAt = (day: number, endMultiplier: number): number =>
    opts.spotPriceUsd * (1 + ((endMultiplier - 1) * day) / opts.horizonDays);

  const simulate = (
    sellEvery: number | null,
    fraction: number,
    sellExisting: boolean,
    endMultiplier: number,
  ): number => {
    let held = sellExisting ? 0 : opts.derpBalance;
    let cash = sellExisting ? proceedsFor(opts.derpBalance * opts.spotPriceUsd * fraction) : 0;
    if (sellExisting) held = opts.derpBalance * (1 - fraction);

    for (let day = 1; day <= opts.horizonDays; day += 1) {
      held += opts.dailyEmission;
      if (sellEvery !== null && day % sellEvery === 0) {
        const toSell = held * fraction;
        cash += proceedsFor(toSell * priceAt(day, endMultiplier));
        held -= toSell;
      }
    }
    // Value whatever is left at the final price, net of impact.
    cash += proceedsFor(held * priceAt(opts.horizonDays, endMultiplier));
    return cash;
  };

  const definitions: { strategy: string; description: string; run: (m: number) => number }[] = [
    {
      strategy: "Sell every reward immediately",
      description: "Sell each print the day it lands. Minimises price exposure and price impact per trade.",
      run: (m) => simulate(1, 1, true, m),
    },
    {
      strategy: "Sell daily",
      description: "Sell the accumulated balance once per day.",
      run: (m) => simulate(1, 1, false, m),
    },
    {
      strategy: "Sell weekly",
      description: "Batch into weekly sales. Fewer gas costs, larger price impact per trade.",
      run: (m) => simulate(7, 1, false, m),
    },
    {
      strategy: "Sell to recover cost basis, then hold",
      description: "Sell only enough to return the capital deployed, then keep the rest.",
      run: (m) => {
        const target = opts.costBasisUsd ?? 0;
        const fraction =
          target > 0 && opts.derpBalance > 0
            ? Math.min(1, target / Math.max(1e-9, opts.derpBalance * opts.spotPriceUsd))
            : 0;
        return simulate(null, fraction, true, m);
      },
    },
    {
      strategy: "Sell 50%, retain 50%",
      description: "Halve the position now and let the rest ride.",
      run: (m) => simulate(null, 0.5, true, m),
    },
    {
      strategy: "Hold everything",
      description: "No sales. Full exposure to the price path and to emission dilution.",
      run: (m) => simulate(null, 0, false, m),
    },
    {
      strategy: `User-defined (${((opts.userFraction ?? 0.25) * 100).toFixed(0)}% weekly)`,
      description: "Your own cadence and size.",
      run: (m) => simulate(7, opts.userFraction ?? 0.25, false, m),
    },
  ];

  return definitions.map((definition) => {
    const outcomes: Record<string, number> = {};
    for (const multiplier of multipliers) {
      outcomes[`${multiplier}x`] = definition.run(multiplier);
    }
    const values = Object.values(outcomes);
    return {
      strategy: definition.strategy,
      description: definition.description,
      outcomesByPriceMultiplier: outcomes,
      bestCase: Math.max(...values),
      worstCase: Math.min(...values),
    };
  });
}
