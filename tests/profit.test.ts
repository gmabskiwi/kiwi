import { describe, expect, it } from "vitest";
import { computeBreakEven, computePayback } from "@/lib/calc/breakeven";
import {
  computeProfit,
  derpCostBasisPerToken,
  grossMiningRevenue,
  type CostLine,
} from "@/lib/calc/profit";
import { computeElectricity, EMPTY_ELECTRICITY } from "@/lib/calc/electricity";
import { estimated, isKnown, onchain, unavailable } from "@/lib/domain/provenance";
import { nativeToUsd, usdToDisplay, type RateTable } from "@/lib/domain/money";

const RATES: RateTable = {
  ethUsd: estimated(3000, "HIGH"),
  apeUsd: estimated(1.2, "HIGH"),
  derpUsd: estimated(0.001, "MEDIUM"),
  gbpUsd: estimated(1.25, "HIGH"),
};

function costLine(overrides: Partial<CostLine> = {}): CostLine {
  return {
    category: "NFT_PURCHASE",
    at: new Date("2026-06-01T00:00:00Z"),
    usd: estimated(1000, "MEDIUM"),
    sunk: true,
    label: "NFT purchase",
    ...overrides,
  };
}

describe("gas and currency conversion", () => {
  it("converts wei to USD at the given rate", () => {
    const usd = nativeToUsd(10n ** 16n, "ETH", RATES); // 0.01 ETH
    expect(usd.value).toBeCloseTo(30, 6);
  });

  it("uses the APE rate on ApeChain, not the ETH rate", () => {
    const usd = nativeToUsd(10n ** 18n, "APE", RATES);
    expect(usd.value).toBeCloseTo(1.2, 6);
  });

  it("returns unavailable, NOT zero, when the native price is missing", () => {
    const usd = nativeToUsd(10n ** 18n, "ETH", {
      ...RATES,
      ethUsd: unavailable<number>("no feed"),
    });
    expect(isKnown(usd)).toBe(false);
    expect(usd.value).toBeNull();
    expect(usd.note).toMatch(/cannot value/i);
  });

  it("converts USD into the display currency", () => {
    const gbp = usdToDisplay(estimated(125, "HIGH"), "GBP", RATES);
    expect(gbp.value).toBeCloseTo(100, 6);
  });

  it("refuses to divide by a zero FX rate", () => {
    const result = usdToDisplay(estimated(100, "HIGH"), "GBP", {
      ...RATES,
      gbpUsd: estimated(0, "LOW"),
    });
    expect(isKnown(result)).toBe(false);
    expect(result.note).toMatch(/refusing to divide/i);
  });
});

describe("historical price conversion", () => {
  it("values a cost at the rate that applied at the time, not today's", () => {
    const historicalEth = estimated(2000, "MEDIUM"); // ETH was cheaper then
    const thenUsd = nativeToUsd(10n ** 18n, "ETH", { ...RATES, ethUsd: historicalEth });
    const nowUsd = nativeToUsd(10n ** 18n, "ETH", RATES);
    expect(thenUsd.value).toBeCloseTo(2000, 6);
    expect(nowUsd.value).toBeCloseTo(3000, 6);
    expect(thenUsd.value).not.toBeCloseTo(nowUsd.value as number, 6);
  });
});

describe("realised versus unrealised profit", () => {
  const baseInputs = {
    costLines: [costLine({ usd: estimated(1000, "MEDIUM") })],
    derpEmitted: 1_000_000,
    derpBalance: 600_000,
    executableDerpProceedsUsd: estimated(540, "MEDIUM"),
    nftLiquidationUsd: estimated(800, "LOW"),
    marginalCostPerDayUsd: estimated(2, "MEDIUM"),
    grossRevenuePerDayUsd: estimated(10, "MEDIUM"),
    activeMiners: 9,
    operationDays: 30,
  };

  it("keeps realised and unrealised profit strictly apart", () => {
    const result = computeProfit({
      ...baseInputs,
      sales: [
        {
          at: new Date("2026-07-15T00:00:00Z"),
          derpAmount: 400_000,
          proceedsUsd: onchain(500),
          feesUsd: onchain(5),
        },
      ],
    });

    // Cost basis is 1000 USD over 1,000,000 DERP = 0.001 USD/DERP.
    // Realised: 500 proceeds − 400 cost − 5 fees = 95.
    expect(result.realizedProfitUsd.value).toBeCloseTo(95, 6);
    // Unrealised: 540 executable − 600 cost = −60.
    expect(result.unrealizedProfitUsd.value).toBeCloseTo(-60, 6);
    // They are different numbers and neither contaminates the other.
    expect(result.realizedProceedsUsd.value).toBeCloseTo(500, 6);
  });

  it("reports realised profit as exactly zero when nothing has been sold", () => {
    const result = computeProfit({ ...baseInputs, sales: [] });
    expect(result.realizedProfitUsd.value).toBe(0);
    expect(result.realizedProfitUsd.source).toBe("ONCHAIN");
    expect(result.percentCapitalRecovered.value).toBe(0);
  });

  it("uses the executable DERP value, not spot × balance", () => {
    const result = computeProfit({ ...baseInputs, sales: [] });
    // Spot × balance would be 600,000 × 0.001 = 600. Executable is 540.
    expect(result.derpInventoryValueUsd.value).toBeCloseTo(540, 6);
  });

  it("computes the net position from all five components", () => {
    const result = computeProfit({ ...baseInputs, sales: [] });
    // 0 realised + 540 DERP + 800 NFT − 1000 capital = 340.
    expect(result.netPositionUsd.value).toBeCloseTo(340, 6);
    expect(result.returnOnDeployedCapital.value).toBeCloseTo(0.34, 6);
  });

  it("marks an annualised return from a short sample as unreliable", () => {
    const short = computeProfit({ ...baseInputs, sales: [], operationDays: 5 });
    expect(short.annualizedReturnReliable).toBe(false);
    expect(short.annualizedReturn.note).toMatch(/UNRELIABLE/);
    expect(short.warnings.join(" ")).toMatch(/not reliable/i);

    const long = computeProfit({ ...baseInputs, sales: [], operationDays: 200 });
    expect(long.annualizedReturnReliable).toBe(true);
  });

  it("excludes unpriced cost lines and says so, rather than treating them as zero", () => {
    const result = computeProfit({
      ...baseInputs,
      costLines: [
        costLine({ usd: estimated(1000, "MEDIUM") }),
        costLine({ usd: unavailable<number>("no historical price") }),
      ],
      sales: [],
    });
    expect(result.unpricedCostCount).toBe(1);
    expect(result.totalCapitalDeployedUsd.value).toBeCloseTo(1000, 6);
    expect(result.warnings.join(" ")).toMatch(/true investment is higher/i);
  });

  it("allocates production cost per DERP for the sold portion", () => {
    const perToken = derpCostBasisPerToken(estimated(1000, "MEDIUM"), 1_000_000);
    expect(perToken.value).toBeCloseTo(0.001, 9);
  });

  it("returns unavailable per-DERP cost when no DERP has been emitted", () => {
    const perToken = derpCostBasisPerToken(estimated(1000, "MEDIUM"), 0);
    expect(isKnown(perToken)).toBe(false);
  });
});

describe("marginal profitability excludes sunk costs", () => {
  it("net profit per day uses only marginal costs", () => {
    const result = computeProfit({
      // A huge sunk cost that must NOT affect the daily figure.
      costLines: [costLine({ usd: estimated(1_000_000, "MEDIUM"), sunk: true })],
      derpEmitted: 1000,
      derpBalance: 1000,
      sales: [],
      executableDerpProceedsUsd: estimated(1, "LOW"),
      nftLiquidationUsd: estimated(1, "LOW"),
      marginalCostPerDayUsd: estimated(2, "MEDIUM"),
      grossRevenuePerDayUsd: estimated(10, "MEDIUM"),
      activeMiners: 9,
      operationDays: 30,
    });

    expect(result.netProfitPerDayUsd.value).toBeCloseTo(8, 6);
    expect(result.marginallyProfitable).toBe(true);
    // Even though the overall position is catastrophically negative.
    expect(result.netPositionUsd.value).toBeLessThan(0);
  });

  it("reports net profit per day as unavailable when a marginal cost is unknown", () => {
    const result = computeProfit({
      costLines: [costLine()],
      derpEmitted: 1000,
      derpBalance: 1000,
      sales: [],
      executableDerpProceedsUsd: estimated(1, "LOW"),
      nftLiquidationUsd: estimated(1, "LOW"),
      marginalCostPerDayUsd: unavailable<number>("electricity not configured"),
      grossRevenuePerDayUsd: estimated(10, "MEDIUM"),
      activeMiners: 9,
      operationDays: 30,
    });
    expect(isKnown(result.netProfitPerDayUsd)).toBe(false);
    expect(result.marginallyProfitable).toBeNull();
  });
});

describe("break-even", () => {
  const inputs = {
    derpPerDay: estimated(10_000, "MEDIUM"),
    marginalCostPerDayUsd: estimated(5, "MEDIUM"),
    totalCapitalDeployedUsd: estimated(3650, "MEDIUM"),
    derpPriceUsd: estimated(0.002, "MEDIUM"),
    recoveryHorizonDays: 365,
  };

  it("computes a marginal break-even price that excludes sunk costs", () => {
    const result = computeBreakEven(inputs);
    // 5 USD/day ÷ 10,000 DERP/day = 0.0005 USD.
    expect(result.marginalBreakEvenPriceUsd.value).toBeCloseTo(0.0005, 9);
    expect(result.marginalBreakEvenPriceUsd.note).toMatch(/deliberately EXCLUDED/);
  });

  it("computes a higher full-recovery price that includes capital", () => {
    const result = computeBreakEven(inputs);
    // (5 + 3650/365) ÷ 10,000 = 0.0015.
    expect(result.fullRecoveryBreakEvenPriceUsd.value).toBeCloseTo(0.0015, 9);
    expect(result.fullRecoveryBreakEvenPriceUsd.value as number).toBeGreaterThan(
      result.marginalBreakEvenPriceUsd.value as number,
    );
  });

  it("computes break-even emission rates at the current price", () => {
    const result = computeBreakEven(inputs);
    // 5 USD/day ÷ 0.002 = 2500 DERP/day.
    expect(result.marginalBreakEvenEmissionPerDay.value).toBeCloseTo(2500, 6);
    // (5 + 10) ÷ 0.002 = 7500 DERP/day.
    expect(result.fullRecoveryEmissionPerDay.value).toBeCloseTo(7500, 6);
  });

  it("computes how far the price can fall before mining stops paying", () => {
    const result = computeBreakEven(inputs);
    // 1 − (0.0005 / 0.002) = 0.75.
    expect(result.priceCushion.value).toBeCloseTo(0.75, 6);
  });

  it("returns unavailable when emission is unknown", () => {
    const result = computeBreakEven({
      ...inputs,
      derpPerDay: unavailable<number>("no reward events"),
    });
    expect(isKnown(result.marginalBreakEvenPriceUsd)).toBe(false);
    expect(result.marginalBreakEvenPriceUsd.note).toMatch(/daily emission is unknown/i);
  });

  it("returns unavailable rather than infinity when emission is zero", () => {
    const result = computeBreakEven({ ...inputs, derpPerDay: estimated(0, "LOW") });
    expect(isKnown(result.marginalBreakEvenPriceUsd)).toBe(false);
  });
});

describe("payback", () => {
  it("computes days to recover at the current run rate", () => {
    const result = computePayback({
      totalCapitalDeployedUsd: estimated(1000, "MEDIUM"),
      realizedProceedsUsd: estimated(400, "MEDIUM"),
      netProfitPerDayUsd: estimated(20, "MEDIUM"),
    });
    expect(result.remainingToRecoverUsd.value).toBeCloseTo(600, 6);
    expect(result.daysToRecover.value).toBeCloseTo(30, 6);
    expect(result.recoveredFraction.value).toBeCloseTo(0.4, 6);
    expect(result.neverRecovers).toBe(false);
  });

  it("says the capital is never recovered when daily profit is negative", () => {
    const result = computePayback({
      totalCapitalDeployedUsd: estimated(1000, "MEDIUM"),
      realizedProceedsUsd: estimated(0, "MEDIUM"),
      netProfitPerDayUsd: estimated(-5, "MEDIUM"),
    });
    expect(result.neverRecovers).toBe(true);
    expect(isKnown(result.daysToRecover)).toBe(false);
    expect(result.daysToRecover.note).toMatch(/never recovered/i);
  });

  it("caps recovered fraction at 100%", () => {
    const result = computePayback({
      totalCapitalDeployedUsd: estimated(1000, "MEDIUM"),
      realizedProceedsUsd: estimated(5000, "MEDIUM"),
      netProfitPerDayUsd: estimated(20, "MEDIUM"),
    });
    expect(result.recoveredFraction.value).toBe(1);
  });
});

describe("electricity", () => {
  it("is EXCLUDED, not zero, until configured", () => {
    const cost = computeElectricity(EMPTY_ELECTRICITY);
    expect(cost.excluded).toBe(true);
    expect(cost.costPerDay.value).toBeNull();
    expect(isKnown(cost.costPerDay)).toBe(false);
    expect(cost.warning).toMatch(/EXCLUDED/);
    expect(cost.warning).toMatch(/not assumed to be zero/i);
  });

  it("charges only the incremental draw over baseline", () => {
    const cost = computeElectricity({
      miningWatts: 210,
      baselineWatts: 60,
      pricePerKwh: 0.3,
      miningHoursPerDay: 24,
      currency: "GBP",
    });
    // 150W incremental, not 210W.
    expect(cost.incrementalWatts.value).toBe(150);
    expect(cost.kwhPerDay.value).toBeCloseTo(3.6, 6);
    expect(cost.costPerDay.value).toBeCloseTo(1.08, 6);
    expect(cost.excluded).toBe(false);
  });

  it("warns when no baseline is set, because the full draw is being charged", () => {
    const cost = computeElectricity({
      miningWatts: 210,
      baselineWatts: null,
      pricePerKwh: 0.3,
      miningHoursPerDay: 24,
      currency: "GBP",
    });
    expect(cost.incrementalWatts.value).toBe(210);
    expect(cost.warning).toMatch(/overstates/i);
  });
});

describe("gross mining revenue valuation methods", () => {
  const prices = {
    spotUsd: estimated(0.002, "MEDIUM"),
    executableUsd: estimated(0.0015, "MEDIUM"),
    atReceiptUsd: estimated(0.003, "MEDIUM"),
  };

  it("values at spot, executable and historical differently", () => {
    expect(grossMiningRevenue(1000, "SPOT", prices).value).toBeCloseTo(2, 6);
    expect(grossMiningRevenue(1000, "EXECUTABLE", prices).value).toBeCloseTo(1.5, 6);
    expect(grossMiningRevenue(1000, "AT_RECEIPT", prices).value).toBeCloseTo(3, 6);
  });

  it("returns unavailable when the chosen price is missing", () => {
    const result = grossMiningRevenue(1000, "EXECUTABLE", {
      ...prices,
      executableUsd: unavailable<number>("no liquidity data"),
    });
    expect(isKnown(result)).toBe(false);
    expect(result.note).toMatch(/Cannot value/i);
  });
});
