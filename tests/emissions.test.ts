import { describe, expect, it } from "vitest";
import {
  detectTrends,
  diffSnapshots,
  emissionsByWindow,
  ewma,
  rollingAverage,
  type RewardEvent,
  type SnapshotPoint,
} from "@/lib/calc/emissions";
import { isKnown } from "@/lib/domain/provenance";

const DECIMALS = 18;
const NOW = new Date("2026-08-03T22:00:00Z");
const DERP = (value: number): bigint => BigInt(value) * 10n ** 18n;

function events(spec: { hoursAgo: number; amount: number }[]): RewardEvent[] {
  return spec.map((s, index) => ({
    at: new Date(NOW.getTime() - s.hoursAgo * 3_600_000),
    amountRaw: DERP(s.amount),
    txHash: `0x${index}`,
    kind: "PRINT" as const,
  }));
}

describe("emission rates by window", () => {
  it("measures DERP emitted exactly and derives a rate from the observed period", () => {
    const windows = emissionsByWindow(
      events([
        { hoursAgo: 20, amount: 100 },
        { hoursAgo: 10, amount: 100 },
        { hoursAgo: 1, amount: 100 },
      ]),
      NOW,
      DECIMALS,
      9,
    );

    const day = windows.find((w) => w.key === "24h");
    expect(day).toBeDefined();
    expect(day?.derp.value).toBe(300);
    expect(day?.derp.exact).toBe(true);
    expect(day?.eventCount).toBe(3);

    // 300 DERP over the 20 observed hours, not over a nominal 24.
    expect(day?.derpPerHour.value).toBeCloseTo(15, 5);
    expect(day?.derpPerDay.value).toBeCloseTo(360, 5);
    expect(day?.derpPerSeatPerDay.value).toBeCloseTo(40, 5);
  });

  it("refuses to state a rate from a single reward event", () => {
    const windows = emissionsByWindow(events([{ hoursAgo: 2, amount: 500 }]), NOW, DECIMALS, 9);
    const day = windows.find((w) => w.key === "24h");

    // The amount is known exactly...
    expect(day?.derp.value).toBe(500);
    // ...but one print tells you an amount, not a frequency.
    expect(isKnown(day!.derpPerHour)).toBe(false);
    expect(day?.derpPerHour.note).toMatch(/not enough to establish a rate/i);
  });

  it("returns unavailable rather than zero for an empty window", () => {
    const windows = emissionsByWindow(events([{ hoursAgo: 100, amount: 50 }]), NOW, DECIMALS, 9);
    const hour = windows.find((w) => w.key === "1h");
    expect(hour?.derp.value).toBe(0);
    expect(isKnown(hour!.derpPerDay)).toBe(false);
  });

  it("reports per-seat rate as unavailable when no seats are mining", () => {
    const windows = emissionsByWindow(
      events([
        { hoursAgo: 20, amount: 100 },
        { hoursAgo: 2, amount: 100 },
      ]),
      NOW,
      DECIMALS,
      0,
    );
    const day = windows.find((w) => w.key === "24h");
    expect(isKnown(day!.derpPerSeatPerDay)).toBe(false);
  });

  it("lowers confidence when the observed period is short", () => {
    const windows = emissionsByWindow(
      events([
        { hoursAgo: 3, amount: 10 },
        { hoursAgo: 1, amount: 10 },
      ]),
      NOW,
      DECIMALS,
      9,
    );
    const day = windows.find((w) => w.key === "24h");
    expect(day?.derpPerHour.confidence).toBe("LOW");
  });
});

describe("snapshot differencing", () => {
  const base: SnapshotPoint = {
    takenAt: new Date("2026-08-01T00:00:00Z"),
    totalTicks: 80_000_000n,
    totalShifts: 130,
    hashRate: 170_000,
    miningMiners: 9,
    activatedMiners: 9,
    pitBoyMineRemaining: 713_000_000n,
    stonkBrokerMineRemaining: 3_259_000_000n,
    pendingDerpRaw: null,
  };
  const later: SnapshotPoint = {
    ...base,
    takenAt: new Date("2026-08-03T00:00:00Z"),
    totalTicks: 80_381_959n,
    totalShifts: 136,
    pitBoyMineRemaining: 712_750_546n,
  };

  it("computes ticks, shifts, miner-hours and per-shift emission", () => {
    const delta = diffSnapshots(base, later, 1200);
    expect(delta.hours).toBeCloseTo(48, 5);
    expect(delta.ticksGained.value).toBe(381_959);
    expect(delta.shiftsCompleted.value).toBe(6);
    expect(delta.activeMinerHours.value).toBeCloseTo(432, 5); // 9 miners × 48h
    expect(delta.derpPerShift.value).toBeCloseTo(200, 5); // 1200 / 6
    expect(delta.derpPerMinerHour.value).toBeCloseTo(1200 / 432, 5);
  });

  it("labels dashboard-derived values as DASHBOARD, not on-chain", () => {
    const delta = diffSnapshots(base, later, 1200);
    expect(delta.ticksGained.source).toBe("DASHBOARD");
    expect(delta.derpEmitted.source).toBe("ONCHAIN");
  });

  it("returns unavailable for DERP-derived rates when no rewards were measured", () => {
    const delta = diffSnapshots(base, later, null);
    expect(isKnown(delta.derpEmitted)).toBe(false);
    expect(isKnown(delta.derpPerShift)).toBe(false);
    expect(isKnown(delta.derpPerMinerHour)).toBe(false);
    // Tick data is still measurable, because it comes from the snapshots.
    expect(isKnown(delta.ticksGained)).toBe(true);
  });

  it("computes our share of mine depletion", () => {
    const delta = diffSnapshots(base, later, 1200);
    expect(delta.pitBoyMineDelta.value).toBe(249_454);
    expect(delta.shareOfMineDepletion.value).toBeCloseTo(1200 / 249_454, 8);
  });
});

describe("averages", () => {
  it("weights recent observations more heavily in an EWMA", () => {
    const flat = ewma([100, 100, 100, 100]);
    expect(flat).toBeCloseTo(100, 5);

    const falling = ewma([100, 100, 100, 50], 0.5);
    expect(falling).toBeLessThan(100);
    expect(falling).toBeGreaterThan(50);
  });

  it("returns null for an empty series rather than zero", () => {
    expect(ewma([])).toBeNull();
  });

  it("emits nulls until the rolling window is full", () => {
    const result = rollingAverage([1, 2, 3, 4], 3);
    expect(result[0]).toBeNull();
    expect(result[1]).toBeNull();
    expect(result[2]).toBeCloseTo(2, 5);
    expect(result[3]).toBeCloseTo(3, 5);
  });
});

describe("trend detection", () => {
  it("detects lengthening gaps between prints", () => {
    const trends = detectTrends({
      events: events([
        { hoursAgo: 40, amount: 100 },
        { hoursAgo: 39, amount: 100 },
        { hoursAgo: 38, amount: 100 },
        { hoursAgo: 30, amount: 100 },
        { hoursAgo: 20, amount: 100 },
        { hoursAgo: 5, amount: 100 },
      ]),
      decimals: DECIMALS,
      snapshots: [],
    });
    expect(trends.some((t) => t.code === "INCREASING_PRINT_INTERVAL")).toBe(true);
  });

  it("detects a fall in reward size", () => {
    const trends = detectTrends({
      events: events([
        { hoursAgo: 60, amount: 200 },
        { hoursAgo: 50, amount: 200 },
        { hoursAgo: 40, amount: 200 },
        { hoursAgo: 30, amount: 100 },
        { hoursAgo: 20, amount: 100 },
        { hoursAgo: 10, amount: 100 },
      ]),
      decimals: DECIMALS,
      snapshots: [],
    });
    const trend = trends.find((t) => t.code === "SUDDEN_REWARD_CHANGE");
    expect(trend).toBeDefined();
    expect(trend?.message).toMatch(/fallen/i);
  });

  it("says explicitly that one snapshot is not enough to measure depletion", () => {
    const trends = detectTrends({
      events: [],
      decimals: DECIMALS,
      snapshots: [
        {
          takenAt: NOW,
          totalTicks: 1n,
          totalShifts: 1,
          hashRate: 1,
          miningMiners: 9,
          activatedMiners: 9,
          pitBoyMineRemaining: 1n,
          stonkBrokerMineRemaining: 1n,
          pendingDerpRaw: null,
        },
      ],
    });
    expect(trends.some((t) => t.message.includes("Only one dashboard snapshot"))).toBe(true);
  });
});
