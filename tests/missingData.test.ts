/**
 * The single most important behaviour in this application: missing data is
 * NEVER silently replaced with zero. These tests pin that down at the
 * primitive level and at the engine level.
 */

import { describe, expect, it } from "vitest";
import {
  combineMeasured,
  estimated,
  isKnown,
  onchain,
  sumKnown,
  sumMeasured,
  unavailable,
  userSupplied,
  combineConfidence,
  combineSource,
  mapMeasured,
} from "@/lib/domain/provenance";
import {
  defaultAssumptions,
  isProjection,
  project,
  projectAllScenarios,
  profitVsPrice,
} from "@/lib/calc/projections";
import { formatUnits, parseUnits, toNumber, mulRatio } from "@/lib/domain/money";

describe("unavailable is not zero", () => {
  it("carries a null value and a reason, distinguishable from a real zero", () => {
    const missing = unavailable<number>("price feed down");
    const genuineZero = onchain(0);

    expect(missing.value).toBeNull();
    expect(genuineZero.value).toBe(0);
    expect(isKnown(missing)).toBe(false);
    expect(isKnown(genuineZero)).toBe(true);
    expect(missing.note).toBe("price feed down");
  });

  it("poisons a sum, rather than being treated as zero inside it", () => {
    const total = sumMeasured([
      onchain(100),
      unavailable<number>("no historical price for 2026-06-01"),
      onchain(50),
    ]);
    expect(isKnown(total)).toBe(false);
    expect(total.note).toMatch(/no historical price/);
  });

  it("sums a clean set exactly", () => {
    const total = sumMeasured([onchain(100), onchain(50)]);
    expect(total.value).toBe(150);
    expect(total.exact).toBe(true);
  });

  it("sumKnown reports how many inputs it had to skip", () => {
    const { total, missingCount } = sumKnown([
      onchain(100),
      unavailable<number>("missing"),
      onchain(50),
    ]);
    expect(total.value).toBe(150);
    expect(missingCount).toBe(1);
    // The partial total must announce its own incompleteness.
    expect(total.confidence).toBe("LOW");
    expect(total.note).toMatch(/1 input\(s\) unavailable/);
  });

  it("propagates unavailability through a combination", () => {
    const result = combineMeasured(
      [onchain(10), unavailable<number>("no rate")],
      ([a, b]) => (a as number) * (b as number),
    );
    expect(isKnown(result)).toBe(false);
  });

  it("propagates unavailability through a map", () => {
    const result = mapMeasured(unavailable<number>("gone"), (v) => v * 2);
    expect(isKnown(result)).toBe(false);
  });
});

describe("provenance combination", () => {
  it("takes the weakest confidence", () => {
    expect(combineConfidence("HIGH", "HIGH")).toBe("HIGH");
    expect(combineConfidence("HIGH", "MEDIUM")).toBe("MEDIUM");
    expect(combineConfidence("HIGH", "MEDIUM", "LOW")).toBe("LOW");
    expect(combineConfidence()).toBe("LOW");
  });

  it("takes the weakest source, so one estimate taints a sum of exact values", () => {
    expect(combineSource("ONCHAIN", "ONCHAIN")).toBe("ONCHAIN");
    expect(combineSource("ONCHAIN", "DASHBOARD")).toBe("DASHBOARD");
    expect(combineSource("ONCHAIN", "ESTIMATED")).toBe("ESTIMATED");
    expect(combineSource("ONCHAIN", "UNAVAILABLE")).toBe("UNAVAILABLE");
  });

  it("labels each construction helper with the right source", () => {
    expect(onchain(1).source).toBe("ONCHAIN");
    expect(estimated(1).source).toBe("ESTIMATED");
    expect(userSupplied(1).source).toBe("USER");
    expect(unavailable<number>("x").source).toBe("UNAVAILABLE");
  });

  it("marks on-chain values exact and estimates inexact", () => {
    expect(onchain(1).exact).toBe(true);
    expect(estimated(1).exact).toBe(false);
  });
});

describe("base-unit arithmetic is exact", () => {
  it("round-trips a decimal string without floating-point drift", () => {
    const raw = parseUnits("0.1", 18);
    expect(raw).toBe(100_000_000_000_000_000n);
    expect(formatUnits(raw, 18)).toBe("0.1");
  });

  it("handles values that a float would mangle", () => {
    const raw = parseUnits("123456789.123456789012345678", 18);
    expect(formatUnits(raw, 18)).toBe("123456789.123456789012345678");
  });

  it("truncates beyond the token's precision rather than rounding up", () => {
    expect(parseUnits("1.9999", 2)).toBe(199n);
  });

  it("handles negatives", () => {
    expect(formatUnits(parseUnits("-1.5", 18), 18)).toBe("-1.5");
  });

  it("converts to a JS number only at the display boundary", () => {
    expect(toNumber(10n ** 18n, 18)).toBe(1);
  });

  it("multiplies by a ratio without losing the base unit", () => {
    expect(mulRatio(10n ** 18n, 0.25)).toBe(25n * 10n ** 16n);
  });

  it("rejects a non-numeric string instead of coercing it to zero", () => {
    expect(() => parseUnits("not a number", 18)).toThrow();
  });
});

describe("projections refuse to run on missing inputs", () => {
  const current = {
    minerCount: 9,
    shiftFeePerMinerDayUsd: 0.1,
    gasPerMinerDayUsd: 0.05,
    electricityPerDayUsd: null,
  };
  const assumptions = defaultAssumptions("BASE", current);

  it("returns unavailable when the emission rate is unknown", () => {
    const result = project(
      {
        baseDerpPerDay: unavailable<number>("no reward events ingested"),
        currentDerpPriceUsd: estimated(0.001, "MEDIUM"),
        totalCapitalDeployedUsd: estimated(1000, "MEDIUM"),
        alreadyRecoveredUsd: 0,
      },
      "BASE",
      assumptions,
    );
    expect(isProjection(result)).toBe(false);
  });

  it("returns unavailable when the DERP price is unknown", () => {
    const result = project(
      {
        baseDerpPerDay: estimated(10_000, "MEDIUM"),
        currentDerpPriceUsd: unavailable<number>("no price feed"),
        totalCapitalDeployedUsd: estimated(1000, "MEDIUM"),
        alreadyRecoveredUsd: 0,
      },
      "BASE",
      assumptions,
    );
    expect(isProjection(result)).toBe(false);
  });

  it("says so explicitly when electricity is excluded", () => {
    const result = project(
      {
        baseDerpPerDay: estimated(10_000, "MEDIUM"),
        currentDerpPriceUsd: estimated(0.001, "MEDIUM"),
        totalCapitalDeployedUsd: estimated(1000, "MEDIUM"),
        alreadyRecoveredUsd: 0,
      },
      "BASE",
      assumptions,
    );
    expect(isProjection(result)).toBe(true);
    if (isProjection(result)) {
      expect(result.note).toMatch(/EXCLUDED/);
    }
  });
});

describe("projections model decay honestly", () => {
  const inputs = {
    baseDerpPerDay: estimated(10_000, "MEDIUM"),
    currentDerpPriceUsd: estimated(0.001, "MEDIUM"),
    totalCapitalDeployedUsd: estimated(1000, "MEDIUM"),
    alreadyRecoveredUsd: 0,
  };
  const current = {
    minerCount: 9,
    shiftFeePerMinerDayUsd: 0.1,
    gasPerMinerDayUsd: 0.05,
    electricityPerDayUsd: 1,
  };

  it("decays emissions in EVERY case, including the optimistic one", () => {
    for (const scenario of ["CONSERVATIVE", "BASE", "OPTIMISTIC"] as const) {
      const assumptions = defaultAssumptions(scenario, current);
      expect(assumptions.dailyEmissionDecay).toBeGreaterThan(0);
    }
  });

  it("produces less emission on a later day than an earlier one", () => {
    const result = project(inputs, "BASE", defaultAssumptions("BASE", current));
    expect(isProjection(result)).toBe(true);
    if (!isProjection(result)) return;
    const first = result.days[0];
    const last = result.days[result.days.length - 1];
    expect(last!.derpEmitted).toBeLessThan(first!.derpEmitted);
  });

  it("orders the three scenarios conservative < base < optimistic", () => {
    const all = projectAllScenarios(inputs, current);
    const value = (scenario: "CONSERVATIVE" | "BASE" | "OPTIMISTIC"): number => {
      const result = all[scenario];
      return isProjection(result) ? result.byHorizon[90].netProfitUsd : NaN;
    };
    expect(value("CONSERVATIVE")).toBeLessThan(value("BASE"));
    expect(value("BASE")).toBeLessThan(value("OPTIMISTIC"));
  });

  it("reports every requested horizon", () => {
    const result = project(inputs, "BASE", defaultAssumptions("BASE", current));
    if (!isProjection(result)) throw new Error("expected a projection");
    for (const horizon of [7, 30, 90, 180, 365] as const) {
      expect(result.byHorizon[horizon]).toBeDefined();
      expect(result.byHorizon[horizon].derpEmitted).toBeGreaterThan(0);
    }
    // Longer horizons accumulate more DERP.
    expect(result.byHorizon[365].derpEmitted).toBeGreaterThan(result.byHorizon[7].derpEmitted);
  });

  it("shows profit rising with the DERP price", () => {
    const series = profitVsPrice(inputs, defaultAssumptions("BASE", current), 90);
    expect(series.length).toBeGreaterThan(0);
    const first = series[0]!;
    const last = series[series.length - 1]!;
    expect(last.priceUsd).toBeGreaterThan(first.priceUsd);
    expect(last.netProfitUsd).toBeGreaterThan(first.netProfitUsd);
  });

  it("returns an empty price sweep rather than fabricating one without a price", () => {
    const series = profitVsPrice(
      { ...inputs, currentDerpPriceUsd: unavailable<number>("no feed") },
      defaultAssumptions("BASE", current),
      90,
    );
    expect(series).toEqual([]);
  });
});
