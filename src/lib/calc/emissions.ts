/**
 * Emission analysis.
 *
 * Two independent measurements are kept side by side and never blended
 * silently:
 *   - REWARD EVENTS: actual DERP minted/claimed on chain. Exact.
 *   - SNAPSHOT DELTAS: differences between manual dashboard snapshots. This is
 *     the only way to see ticks, H/s and shifts, which are browser state.
 *
 * Every rate is labelled with which measurement produced it, and a window with
 * too little data returns `unavailable` rather than a confident-looking number
 * extrapolated from one event.
 */

import { toNumber } from "@/lib/domain/money";
import {
  estimated,
  onchain,
  dashboard,
  unavailable,
  type Measured,
} from "@/lib/domain/provenance";

export interface RewardEvent {
  at: Date;
  /** DERP base units received. */
  amountRaw: bigint;
  txHash: string;
  /** DERP_PRINT or DERP_CLAIM. */
  kind: "PRINT" | "CLAIM";
}

export interface SnapshotPoint {
  takenAt: Date;
  totalTicks: bigint;
  totalShifts: number;
  hashRate: number;
  miningMiners: number;
  activatedMiners: number;
  pitBoyMineRemaining: bigint | null;
  stonkBrokerMineRemaining: bigint | null;
  pendingDerpRaw: bigint | null;
}

export const EMISSION_WINDOWS = [
  { key: "1h", label: "Last hour", hours: 1 },
  { key: "6h", label: "Last 6 hours", hours: 6 },
  { key: "24h", label: "Last 24 hours", hours: 24 },
  { key: "3d", label: "Last 3 days", hours: 72 },
  { key: "7d", label: "Last 7 days", hours: 168 },
  { key: "lifetime", label: "Lifetime", hours: Number.POSITIVE_INFINITY },
] as const;

export type EmissionWindowKey = (typeof EMISSION_WINDOWS)[number]["key"];

export interface WindowedEmission {
  key: EmissionWindowKey;
  label: string;
  /** DERP emitted inside the window. */
  derp: Measured<number>;
  /** DERP per hour across the window. */
  derpPerHour: Measured<number>;
  /** DERP per day, extrapolated from the window's observed rate. */
  derpPerDay: Measured<number>;
  /** DERP per mining seat per day. */
  derpPerSeatPerDay: Measured<number>;
  eventCount: number;
  /** Hours of data actually covered — often less than the window length. */
  coveredHours: number;
}

const MIN_EVENTS_FOR_RATE = 2;

/**
 * Emission rates per window, measured from actual reward events.
 *
 * A window containing fewer than two events cannot support a rate: one print
 * tells you an amount, not a frequency. Those windows return `unavailable`
 * with an explanation rather than dividing by the window length and pretending.
 */
export function emissionsByWindow(
  events: RewardEvent[],
  now: Date,
  decimals: number,
  activeSeats: number,
): WindowedEmission[] {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const earliest = sorted[0]?.at ?? null;

  return EMISSION_WINDOWS.map((window) => {
    const cutoff =
      window.hours === Number.POSITIVE_INFINITY
        ? new Date(0)
        : new Date(now.getTime() - window.hours * 3_600_000);
    const inWindow = sorted.filter((e) => e.at >= cutoff);
    const totalRaw = inWindow.reduce((sum, e) => sum + e.amountRaw, 0n);
    const total = toNumber(totalRaw, decimals);

    // Only count hours we actually observed. Extrapolating a 7-day rate from
    // 6 hours of history would be a fabrication.
    const windowStart =
      window.hours === Number.POSITIVE_INFINITY
        ? (earliest ?? now)
        : new Date(Math.max(cutoff.getTime(), earliest?.getTime() ?? cutoff.getTime()));
    const coveredHours = Math.max(
      0,
      (now.getTime() - windowStart.getTime()) / 3_600_000,
    );

    const base = {
      key: window.key,
      label: window.label,
      eventCount: inWindow.length,
      coveredHours,
    };

    if (inWindow.length === 0) {
      const reason = `No DERP reward events in the ${window.label.toLowerCase()} window.`;
      return {
        ...base,
        derp: onchain(0, now, reason),
        derpPerHour: unavailable<number>(reason),
        derpPerDay: unavailable<number>(reason),
        derpPerSeatPerDay: unavailable<number>(reason),
      };
    }

    const derp = onchain(total, now, `${inWindow.length} reward event(s) summed exactly.`);

    if (inWindow.length < MIN_EVENTS_FOR_RATE || coveredHours <= 0) {
      const reason = `Only ${inWindow.length} reward event in this window — not enough to establish a rate. The amount is exact; the rate is not yet measurable.`;
      return {
        ...base,
        derp,
        derpPerHour: unavailable<number>(reason),
        derpPerDay: unavailable<number>(reason),
        derpPerSeatPerDay: unavailable<number>(reason),
      };
    }

    const perHour = total / coveredHours;
    const confidence = coveredHours >= 24 ? "HIGH" : coveredHours >= 6 ? "MEDIUM" : "LOW";
    const note = `${total.toLocaleString()} DERP over ${coveredHours.toFixed(1)} observed hours.`;

    return {
      ...base,
      derp,
      derpPerHour: estimated(perHour, confidence, note),
      derpPerDay: estimated(perHour * 24, confidence, note),
      derpPerSeatPerDay:
        activeSeats > 0
          ? estimated(
              (perHour * 24) / activeSeats,
              confidence,
              `${note} Divided across ${activeSeats} mining seat(s).`,
            )
          : unavailable<number>("No seats recorded as mining, so per-seat rate is undefined."),
    };
  });
}

export interface SnapshotDelta {
  fromAt: Date;
  toAt: Date;
  hours: number;
  ticksGained: Measured<number>;
  shiftsCompleted: Measured<number>;
  activeMinerHours: Measured<number>;
  ticksPerSecond: Measured<number>;
  /** DERP emitted between snapshots, when the dashboard exposes it. */
  derpEmitted: Measured<number>;
  derpPerMinerHour: Measured<number>;
  derpPerSeatPerDay: Measured<number>;
  derpPerShift: Measured<number>;
  pitBoyMineDelta: Measured<number>;
  stonkBrokerMineDelta: Measured<number>;
  /** Our share of the mine's depletion, where both numbers exist. */
  shareOfMineDepletion: Measured<number>;
}

/**
 * Difference two dashboard snapshots.
 *
 * `derpBetween` is the DERP measured on chain over the same interval; when it
 * is null the DERP-derived figures come back unavailable rather than zero,
 * because a dashboard snapshot alone does not reveal emission.
 */
export function diffSnapshots(
  previous: SnapshotPoint,
  current: SnapshotPoint,
  derpBetween: number | null,
): SnapshotDelta {
  const hours = (current.takenAt.getTime() - previous.takenAt.getTime()) / 3_600_000;
  const safeHours = hours > 0 ? hours : 0;

  const ticks = Number(current.totalTicks - previous.totalTicks);
  const shifts = current.totalShifts - previous.totalShifts;
  // Average the miner count across the interval — the count can change.
  const avgMiners = (previous.miningMiners + current.miningMiners) / 2;
  const minerHours = avgMiners * safeHours;

  const timeNote = `Measured across ${safeHours.toFixed(2)} hours between two dashboard snapshots.`;

  const mineDelta = (
    a: bigint | null,
    b: bigint | null,
    label: string,
  ): Measured<number> =>
    a === null || b === null
      ? unavailable<number>(`${label} was not recorded on both snapshots.`)
      : dashboard(Number(a - b), current.takenAt, `${label} depletion over the interval.`);

  const pitBoyMineDelta = mineDelta(
    previous.pitBoyMineRemaining,
    current.pitBoyMineRemaining,
    "PitBoy mine remaining",
  );
  const stonkBrokerMineDelta = mineDelta(
    previous.stonkBrokerMineRemaining,
    current.stonkBrokerMineRemaining,
    "StonkBroker mine remaining",
  );

  const derpEmitted =
    derpBetween === null
      ? unavailable<number>(
          "No on-chain DERP reward events were recorded between these snapshots, and the dashboard does not expose cumulative DERP. Emission over this interval is unknown.",
        )
      : onchain(derpBetween, current.takenAt, "Summed from on-chain reward events in the interval.");

  const perMinerHour =
    derpBetween === null
      ? unavailable<number>("DERP emitted over the interval is unknown.")
      : minerHours > 0
        ? estimated(derpBetween / minerHours, safeHours >= 6 ? "MEDIUM" : "LOW", timeNote)
        : unavailable<number>("No miner-hours were accumulated in this interval.");

  return {
    fromAt: previous.takenAt,
    toAt: current.takenAt,
    hours: safeHours,
    ticksGained: dashboard(ticks, current.takenAt, timeNote),
    shiftsCompleted: dashboard(shifts, current.takenAt, timeNote),
    activeMinerHours:
      safeHours > 0
        ? estimated(
            minerHours,
            "MEDIUM",
            `${avgMiners} miners averaged across ${safeHours.toFixed(2)} hours.`,
          )
        : unavailable<number>("Snapshots are not separated in time."),
    ticksPerSecond:
      safeHours > 0
        ? dashboard(ticks / (safeHours * 3600), current.takenAt, timeNote)
        : unavailable<number>("Snapshots are not separated in time."),
    derpEmitted,
    derpPerMinerHour: perMinerHour,
    derpPerSeatPerDay:
      derpBetween === null
        ? unavailable<number>("DERP emitted over the interval is unknown.")
        : safeHours > 0 && avgMiners > 0
          ? estimated(
              (derpBetween / safeHours) * 24 / avgMiners,
              safeHours >= 6 ? "MEDIUM" : "LOW",
              timeNote,
            )
          : unavailable<number>("No mining seats or no elapsed time."),
    derpPerShift:
      derpBetween === null
        ? unavailable<number>("DERP emitted over the interval is unknown.")
        : shifts > 0
          ? estimated(derpBetween / shifts, "MEDIUM", `${shifts} shift(s) completed.`)
          : unavailable<number>("No shifts completed between these snapshots."),
    pitBoyMineDelta,
    shareOfMineDepletion:
      derpBetween === null || pitBoyMineDelta.value === null || pitBoyMineDelta.value <= 0
        ? unavailable<number>(
            "Needs both our measured DERP and a positive change in the PitBoy mine balance.",
          )
        : estimated(
            derpBetween / pitBoyMineDelta.value,
            "LOW",
            "Our DERP as a fraction of the PitBoy mine's total depletion — a proxy for our share of network mining.",
          ),
    stonkBrokerMineDelta,
  };
}

/**
 * Exponentially weighted moving average of daily emission.
 * `alpha` weights the most recent day; 0.3 responds in roughly a week.
 */
export function ewma(values: number[], alpha = 0.3): number | null {
  if (values.length === 0) return null;
  let accumulator = values[0] as number;
  for (let i = 1; i < values.length; i += 1) {
    accumulator = alpha * (values[i] as number) + (1 - alpha) * accumulator;
  }
  return accumulator;
}

/** Simple trailing rolling mean. */
export function rollingAverage(values: number[], window: number): (number | null)[] {
  return values.map((_, index) => {
    if (index + 1 < window) return null;
    const slice = values.slice(index + 1 - window, index + 1);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
}

/** Bucket reward events into per-day DERP totals. */
export function dailyEmissionSeries(
  events: RewardEvent[],
  decimals: number,
): { date: string; derp: number }[] {
  const buckets = new Map<string, bigint>();
  for (const event of events) {
    const key = event.at.toISOString().slice(0, 10);
    buckets.set(key, (buckets.get(key) ?? 0n) + event.amountRaw);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, raw]) => ({ date, derp: toNumber(raw, decimals) }));
}

export interface EmissionTrend {
  code:
    | "FALLING_DERP_PER_SEAT"
    | "INCREASING_PRINT_INTERVAL"
    | "OFFLINE_PERIOD"
    | "SUDDEN_REWARD_CHANGE"
    | "MINE_DEPLETING"
    | "SEAT_COUNT_CHANGED";
  severity: "INFO" | "WARNING" | "CRITICAL";
  message: string;
}

/**
 * Detect the things that make a present-day rate a bad predictor of the
 * future: falling per-seat yield, lengthening gaps between prints, downtime,
 * step changes in reward size, mine depletion and seat-count changes.
 */
export function detectTrends(opts: {
  events: RewardEvent[];
  decimals: number;
  snapshots: SnapshotPoint[];
  /** Hours with no print that count as downtime. */
  offlineThresholdHours?: number;
}): EmissionTrend[] {
  const trends: EmissionTrend[] = [];
  const { events, decimals, snapshots } = opts;
  const offlineThreshold = opts.offlineThresholdHours ?? 12;
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());

  // --- Gaps between prints -------------------------------------------------
  if (sorted.length >= 4) {
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1] as RewardEvent;
      const current = sorted[i] as RewardEvent;
      gaps.push((current.at.getTime() - previous.at.getTime()) / 3_600_000);
    }
    const half = Math.floor(gaps.length / 2);
    const firstHalf = gaps.slice(0, half);
    const secondHalf = gaps.slice(half);
    const meanFirst = mean(firstHalf);
    const meanSecond = mean(secondHalf);
    if (meanFirst !== null && meanSecond !== null && meanSecond > meanFirst * 1.25) {
      trends.push({
        code: "INCREASING_PRINT_INTERVAL",
        severity: "WARNING",
        message: `Time between prints has lengthened from ${meanFirst.toFixed(2)}h to ${meanSecond.toFixed(2)}h — a ${(((meanSecond - meanFirst) / meanFirst) * 100).toFixed(0)}% increase. Emission is slowing.`,
      });
    }

    const longest = Math.max(...gaps);
    if (longest >= offlineThreshold) {
      trends.push({
        code: "OFFLINE_PERIOD",
        severity: "INFO",
        message: `A ${longest.toFixed(1)}-hour gap with no prints was observed. If the rig was offline, lifetime rates understate what the seats can do while running.`,
      });
    }
  }

  // --- Reward size step changes -------------------------------------------
  if (sorted.length >= 6) {
    const amounts = sorted.map((e) => toNumber(e.amountRaw, decimals));
    const half = Math.floor(amounts.length / 2);
    const meanFirst = mean(amounts.slice(0, half));
    const meanSecond = mean(amounts.slice(half));
    if (meanFirst !== null && meanSecond !== null && meanFirst > 0) {
      const change = (meanSecond - meanFirst) / meanFirst;
      if (Math.abs(change) >= 0.25) {
        trends.push({
          code: "SUDDEN_REWARD_CHANGE",
          severity: change < 0 ? "WARNING" : "INFO",
          message: `Average reward per print has ${change < 0 ? "fallen" : "risen"} ${Math.abs(change * 100).toFixed(0)}% between the first and second half of the record (${meanFirst.toFixed(0)} → ${meanSecond.toFixed(0)} DERP).`,
        });
      }
    }
  }

  // --- Snapshot-derived signals -------------------------------------------
  const orderedSnapshots = [...snapshots].sort(
    (a, b) => a.takenAt.getTime() - b.takenAt.getTime(),
  );
  if (orderedSnapshots.length >= 2) {
    const first = orderedSnapshots[0] as SnapshotPoint;
    const last = orderedSnapshots[orderedSnapshots.length - 1] as SnapshotPoint;

    if (first.miningMiners !== last.miningMiners) {
      trends.push({
        code: "SEAT_COUNT_CHANGED",
        severity: "INFO",
        message: `Mining seat count changed from ${first.miningMiners} to ${last.miningMiners}. Per-seat rates across this period mix two different configurations.`,
      });
    }

    if (
      first.pitBoyMineRemaining !== null &&
      last.pitBoyMineRemaining !== null &&
      first.pitBoyMineRemaining > last.pitBoyMineRemaining
    ) {
      const depleted = Number(first.pitBoyMineRemaining - last.pitBoyMineRemaining);
      const hours = (last.takenAt.getTime() - first.takenAt.getTime()) / 3_600_000;
      if (hours > 0 && Number(last.pitBoyMineRemaining) > 0) {
        const perDay = (depleted / hours) * 24;
        const daysLeft = Number(last.pitBoyMineRemaining) / perDay;
        trends.push({
          code: "MINE_DEPLETING",
          severity: daysLeft < 90 ? "WARNING" : "INFO",
          message: `The PitBoy mine is depleting at roughly ${perDay.toLocaleString(undefined, { maximumFractionDigits: 0 })} DERP/day. At that pace the remaining balance lasts about ${daysLeft.toFixed(0)} days. Do not assume the current rate continues past that.`,
        });
      }
    }
  } else {
    trends.push({
      code: "MINE_DEPLETING",
      severity: "INFO",
      message:
        "Only one dashboard snapshot exists, so mine depletion and tick rate cannot be measured yet. Add a second snapshot to unlock these.",
    });
  }

  return trends;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}
