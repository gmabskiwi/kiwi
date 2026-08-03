import { describe, expect, it } from "vitest";
import {
  analyseAnchorSale,
  quoteDerpLadder,
  quoteDerpSale,
  valueNftLiquidation,
} from "@/lib/calc/liquidation";
import { marginalProfitPerSeatDay, recommend } from "@/lib/calc/recommend";
import type { RecommendationInputs } from "@/lib/calc/recommend";
import { estimated, isKnown, onchain, unavailable } from "@/lib/domain/provenance";

describe("DERP slippage-adjusted liquidation", () => {
  const input = {
    balance: 1_000_000,
    spotUsd: estimated(0.001, "MEDIUM"),
    poolLiquidityUsd: estimated(10_000, "MEDIUM"),
    swapFeeRate: 0.003,
  };

  it("realises materially less than spot for a large sale", () => {
    const quote = quoteDerpSale(input, 1);
    expect(quote.notionalUsd).toBeCloseTo(1000, 6);
    // 1000 / (1 + 2000/10000) = 833.33, then 0.3% fee.
    expect(quote.proceedsUsd.value).toBeCloseTo(833.333 * 0.997, 2);
    expect(quote.priceImpact.value).toBeCloseTo(1 / 6, 4);
    expect(quote.proceedsUsd.value as number).toBeLessThan(quote.notionalUsd);
  });

  it("has superlinear price impact, so selling in pieces beats selling at once", () => {
    const ladder = quoteDerpLadder(input);
    const tenth = ladder.find((q) => q.fraction === 0.1);
    const whole = ladder.find((q) => q.fraction === 1);

    expect(tenth?.priceImpact.value as number).toBeLessThan(
      whole?.priceImpact.value as number,
    );
    // Ten separate 10% sales realise more than one 100% sale.
    expect((tenth?.proceedsUsd.value as number) * 10).toBeGreaterThan(
      whole?.proceedsUsd.value as number,
    );
  });

  it("refuses to assume zero slippage when liquidity is unknown", () => {
    const quote = quoteDerpSale(
      { ...input, poolLiquidityUsd: unavailable<number>("no pool data") },
      1,
    );
    expect(isKnown(quote.proceedsUsd)).toBe(false);
    expect(quote.proceedsUsd.note).toMatch(/almost certainly too high/i);
    // The naive figure is still reported, but clearly separated.
    expect(quote.notionalUsd).toBeCloseTo(1000, 6);
  });

  it("returns unavailable when the DERP price is unknown", () => {
    const quote = quoteDerpSale(
      { ...input, spotUsd: unavailable<number>("no price feed") },
      1,
    );
    expect(isKnown(quote.proceedsUsd)).toBe(false);
    expect(quote.notionalUsd).toBe(0);
  });

  it("lowers confidence when the sale is large relative to the pool", () => {
    const quote = quoteDerpSale(
      { ...input, poolLiquidityUsd: estimated(1000, "MEDIUM") },
      1,
    );
    expect(quote.proceedsUsd.confidence).toBe("LOW");
  });
});

describe("NFT liquidation", () => {
  it("prefers a token-specific offer over a collection bid or the floor", () => {
    const value = valueNftLiquidation({
      tokenOfferNative: estimated(1.0, "MEDIUM"),
      bestOfferNative: estimated(0.8, "MEDIUM"),
      floorNative: estimated(1.5, "MEDIUM"),
    });
    expect(value.basis).toBe("TOKEN_OFFER");
    expect(value.liquidityRisk).toBe("LOW");
  });

  it("uses the best bid, not the floor, when no token offer exists", () => {
    const value = valueNftLiquidation({
      bestOfferNative: estimated(0.8, "MEDIUM"),
      floorNative: estimated(1.5, "MEDIUM"),
    });
    expect(value.basis).toBe("COLLECTION_OFFER");
    expect(value.grossNative.value).toBeCloseTo(0.8, 6);
  });

  it("haircuts a floor ask and marks it HIGH liquidity risk", () => {
    const value = valueNftLiquidation({
      bestOfferNative: unavailable<number>("no bids"),
      floorNative: estimated(1.0, "MEDIUM"),
      floorHaircut: 0.15,
    });
    expect(value.basis).toBe("FLOOR_HAIRCUT");
    expect(value.grossNative.value).toBeCloseTo(0.85, 6);
    expect(value.liquidityRisk).toBe("HIGH");
    expect(value.explanation).toMatch(/floor ASK|finding a buyer/i);
  });

  it("deducts the creator royalty, marketplace fee and gas", () => {
    const value = valueNftLiquidation({
      bestOfferNative: estimated(1.0, "MEDIUM"),
      floorNative: estimated(1.2, "MEDIUM"),
      royaltyRate: 0.05,
      marketplaceFeeRate: 0.025,
      gasNative: 0.001,
    });
    expect(value.royaltyNative.value).toBeCloseTo(0.05, 6);
    expect(value.marketplaceFeeNative.value).toBeCloseTo(0.025, 6);
    expect(value.netNative.value).toBeCloseTo(1 - 0.05 - 0.025 - 0.001, 6);
  });

  it("returns unavailable when no offer and no floor exist", () => {
    const value = valueNftLiquidation({
      bestOfferNative: unavailable<number>("no bids"),
      floorNative: unavailable<number>("no listings"),
    });
    expect(value.basis).toBe("NONE");
    expect(isKnown(value.netNative)).toBe(false);
  });
});

describe("anchor sale accounting", () => {
  const base = {
    netProceedsUsd: estimated(500, "LOW"),
    affectedSeats: 9,
    reactivationCostPerSeatUsd: estimated(30, "MEDIUM"),
    downtimeHours: 24,
    netProfitPerSeatHourUsd: estimated(0.5, "MEDIUM"),
    replacementAnchorAvailable: true,
  };

  it("charges reactivation of every affected seat plus downtime", () => {
    const result = analyseAnchorSale(base);
    expect(result.reactivationCostUsd.value).toBeCloseTo(270, 6); // 9 × 30
    expect(result.downtimeCostUsd.value).toBeCloseTo(108, 6); // 9 × 0.5 × 24
    // 500 − 270 − 108 − 0 = 122.
    expect(result.netEffectUsd.value).toBeCloseTo(122, 6);
    expect(result.destroysValue).toBe(false);
  });

  it("shows the sale destroying value once consequences are charged", () => {
    const result = analyseAnchorSale({ ...base, netProceedsUsd: estimated(300, "LOW") });
    expect(result.netEffectUsd.value).toBeCloseTo(-78, 6);
    expect(result.destroysValue).toBe(true);
  });

  it("always carries the deactivation warning", () => {
    const result = analyseAnchorSale(base);
    expect(result.warnings.join(" ")).toMatch(/may deactivate all paid seats/i);
  });

  it("refuses to value the sale when no replacement anchor exists", () => {
    const result = analyseAnchorSale({ ...base, replacementAnchorAvailable: false });
    expect(isKnown(result.netEffectUsd)).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/may end the mining operation entirely/i);
  });

  it("refuses to value the sale when the activation cost has never been observed", () => {
    const result = analyseAnchorSale({
      ...base,
      reactivationCostPerSeatUsd: unavailable<number>("no activation transactions found"),
    });
    expect(isKnown(result.netEffectUsd)).toBe(false);
    expect(result.reactivationCostUsd.note).toMatch(/unreliable/i);
  });
});

describe("marginal mining decision", () => {
  const inputs: RecommendationInputs = {
    grossRevenuePerSeatDayUsd: estimated(1.0, "MEDIUM"),
    shiftFeePerSeatDayUsd: estimated(0.1, "MEDIUM"),
    gasPerSeatDayUsd: estimated(0.05, "MEDIUM"),
    electricityPerSeatDayUsd: estimated(0.2, "HIGH"),
    tokenRiskHaircut: 0.25,
    opportunityCostPerSeatDayUsd: estimated(0.15, "LOW"),
    activeMiners: 9,
    ownedNfts: 9,
    panelCapacity: 16,
    derpBalance: 1_000_000,
    derpExecutableProceedsUsd: estimated(800, "MEDIUM"),
    derpSpotValueUsd: estimated(1000, "MEDIUM"),
    totalCapitalDeployedUsd: estimated(2000, "MEDIUM"),
    realizedProceedsUsd: onchain(0),
    nftNetProceedsUsd: estimated(200, "LOW"),
    buyAnotherAllInCostUsd: estimated(250, "LOW"),
    activationCostUsd: estimated(30, "MEDIUM"),
    anchorSaleNetEffectUsd: estimated(-100, "LOW"),
    anchorReplacementAvailable: true,
    mineRemaining: 712_750_546,
    mineDaysRemaining: 400,
    observedDailyDecay: 0.008,
    criticalDataGaps: [],
    historyDays: 60,
  };

  it("charges every incremental cost, not just gas", () => {
    const result = marginalProfitPerSeatDay(inputs);
    // 1.0 × 0.75 risk-adjusted = 0.75, less 0.1 + 0.05 + 0.2 + 0.15 = 0.25.
    expect(result.value).toBeCloseTo(0.25, 6);
    expect(result.missing).toHaveLength(0);
  });

  it("does NOT call mining profitable merely because revenue exceeds gas", () => {
    // Revenue 0.3 comfortably beats gas of 0.05, but loses after everything else.
    const result = marginalProfitPerSeatDay({
      ...inputs,
      grossRevenuePerSeatDayUsd: estimated(0.3, "MEDIUM"),
    });
    expect(result.breakdown.gross as number).toBeGreaterThan(
      result.breakdown.gas as number,
    );
    expect(result.value as number).toBeLessThan(0);
  });

  it("recommends pausing, and never continuing, when the marginal result is negative", () => {
    const { ranked } = recommend({
      ...inputs,
      grossRevenuePerSeatDayUsd: estimated(0.3, "MEDIUM"),
    });
    expect(ranked.some((r) => r.action === "PAUSE_MINING")).toBe(true);
    expect(ranked.some((r) => r.action === "CONTINUE_MINING_ALL")).toBe(false);
  });

  it("recommends continuing when the marginal result is positive", () => {
    const { ranked } = recommend(inputs);
    expect(ranked.some((r) => r.action === "CONTINUE_MINING_ALL")).toBe(true);
  });

  it("ignores sunk costs entirely in the marginal decision", () => {
    const huge = marginalProfitPerSeatDay({
      ...inputs,
      totalCapitalDeployedUsd: estimated(10_000_000, "MEDIUM"),
    });
    const normal = marginalProfitPerSeatDay(inputs);
    expect(huge.value).toBeCloseTo(normal.value as number, 9);
  });

  it("reports missing inputs instead of treating them as zero", () => {
    const result = marginalProfitPerSeatDay({
      ...inputs,
      electricityPerSeatDayUsd: unavailable<number>("not configured"),
    });
    expect(result.missing.join(" ")).toMatch(/electricity/i);
    // The figure still computes, but the caller is told it is overstated:
    // 0.75 risk-adjusted revenue less 0.1 shift, 0.05 gas and 0.15 opportunity
    // cost, with electricity omitted rather than assumed to be zero.
    expect(result.value).toBeCloseTo(0.45, 6);
  });

  it("caps confidence to LOW when critical data gaps exist", () => {
    const { ranked } = recommend({
      ...inputs,
      criticalDataGaps: ["DERP contract unverified"],
    });
    expect(ranked.every((r) => r.confidence === "LOW")).toBe(true);
  });

  it("always advises against selling the anchor, with the reasons", () => {
    const { advisories } = recommend(inputs);
    const anchor = advisories.find((a) => a.action === "DO_NOT_SELL_ANCHOR");
    expect(anchor).toBeDefined();
    expect(anchor?.assumptions.join(" ")).toMatch(/deactivates every paid seat/i);
    expect(anchor?.risks.join(" ")).toMatch(/fresh capital cost/i);
  });

  it("models dilution when costing another miner, and flags unverified panel capacity", () => {
    const { ranked } = recommend(inputs);
    const buy = ranked.find(
      (r) => r.action === "BUY_AND_ACTIVATE_ANOTHER" || r.action === "DO_NOT_ADD_MINERS",
    );
    expect(buy).toBeDefined();
    expect(buy?.assumptions.join(" ")).toMatch(/dilution is modelled/i);
    expect(buy?.risks.join(" ")).toMatch(/NOT confirmed that an unused seat can be occupied/i);
  });

  it("gives every recommendation assumptions, risks and what would change it", () => {
    const { ranked, advisories } = recommend(inputs);
    for (const recommendation of [...ranked, ...advisories]) {
      expect(recommendation.horizonDays).toBeGreaterThan(0);
      expect(["LOW", "MEDIUM", "HIGH"]).toContain(recommendation.confidence);
      expect(recommendation.summary.length).toBeGreaterThan(0);
      expect(recommendation.whatWouldChangeThis.length).toBeGreaterThan(0);
    }
  });

  it("ranks by expected value, highest first", () => {
    const { ranked } = recommend(inputs);
    const values = ranked.map((r) => r.expectedValueUsd ?? -Infinity);
    const sorted = [...values].sort((a, b) => b - a);
    expect(values).toEqual(sorted);
  });
});
