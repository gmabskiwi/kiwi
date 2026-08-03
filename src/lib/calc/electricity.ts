/**
 * Electricity cost attribution.
 *
 * Two deliberate choices:
 *
 *  1. Electricity defaults to EXCLUDED, not to zero. Until the user supplies
 *     wattage and a tariff, every electricity figure is `unavailable` and the
 *     UI shows a warning. Treating an unknown cost as zero would flatter every
 *     profitability number in the app.
 *
 *  2. Only the INCREMENTAL draw is attributed. If a machine idles at 60W and
 *     draws 210W while mining, mining costs 150W — not 210W. The baseline
 *     would be spent whether or not the rig was mining, so charging it to the
 *     operation would overstate the cost of continuing.
 */

import { estimated, unavailable, userSupplied, type Measured } from "@/lib/domain/provenance";

export interface ElectricityInputs {
  /** Total device draw while mining, watts. */
  miningWatts: number | null;
  /** Draw when idle/not mining, watts. Subtracted as the baseline. */
  baselineWatts: number | null;
  /** Tariff, currency units per kWh. */
  pricePerKwh: number | null;
  /** Hours per day the rig actually mines. */
  miningHoursPerDay: number | null;
  /** Currency the tariff is quoted in. */
  currency: "GBP" | "USD";
}

export const EMPTY_ELECTRICITY: ElectricityInputs = {
  miningWatts: null,
  baselineWatts: null,
  pricePerKwh: null,
  miningHoursPerDay: null,
  currency: "GBP",
};

export interface ElectricityCost {
  /** Watts genuinely attributable to mining. */
  incrementalWatts: Measured<number>;
  kwhPerDay: Measured<number>;
  costPerDay: Measured<number>;
  costPerHour: Measured<number>;
  currency: "GBP" | "USD";
  /** True when the user has not supplied enough to compute anything. */
  excluded: boolean;
  warning: string | null;
}

export function isElectricityConfigured(inputs: ElectricityInputs): boolean {
  return (
    inputs.miningWatts !== null &&
    inputs.pricePerKwh !== null &&
    inputs.miningHoursPerDay !== null
  );
}

export function computeElectricity(inputs: ElectricityInputs): ElectricityCost {
  if (!isElectricityConfigured(inputs)) {
    const missing: string[] = [];
    if (inputs.miningWatts === null) missing.push("device wattage while mining");
    if (inputs.pricePerKwh === null) missing.push("electricity price per kWh");
    if (inputs.miningHoursPerDay === null) missing.push("mining hours per day");
    const warning = `Electricity is EXCLUDED from all profit figures because ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set. It is excluded, not assumed to be zero — every profit number below is therefore an overstatement by an unknown amount.`;
    return {
      incrementalWatts: unavailable<number>(warning),
      kwhPerDay: unavailable<number>(warning),
      costPerDay: unavailable<number>(warning),
      costPerHour: unavailable<number>(warning),
      currency: inputs.currency,
      excluded: true,
      warning,
    };
  }

  const miningWatts = inputs.miningWatts as number;
  const baseline = inputs.baselineWatts ?? 0;
  const hours = inputs.miningHoursPerDay as number;
  const price = inputs.pricePerKwh as number;

  // The incremental draw is what mining actually adds.
  const incremental = Math.max(0, miningWatts - baseline);
  const kwhPerDay = (incremental / 1000) * hours;
  const costPerDay = kwhPerDay * price;

  const note =
    baseline > 0
      ? `${miningWatts}W while mining less a ${baseline}W baseline = ${incremental}W attributable, for ${hours}h/day at ${price}/kWh.`
      : `${miningWatts}W for ${hours}h/day at ${price}/kWh. No baseline was set, so the full draw is charged to mining — set a baseline to avoid overstating this cost.`;

  return {
    incrementalWatts: userSupplied(incremental, note),
    kwhPerDay: estimated(kwhPerDay, "HIGH", note),
    costPerDay: estimated(costPerDay, "HIGH", note),
    costPerHour: estimated(hours > 0 ? costPerDay / hours : 0, "HIGH", note),
    currency: inputs.currency,
    excluded: false,
    warning:
      baseline === 0
        ? "No baseline wattage set. The device's entire draw is being charged to mining, which overstates the attributable cost."
        : null,
  };
}
