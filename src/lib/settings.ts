/**
 * Settings: user-editable assumptions, validated with Zod.
 *
 * Defaults are chosen to be honest rather than flattering. Electricity starts
 * as `null` (excluded and warned about), not as `0`.
 */

import { z } from "zod";
import { ALLOCATION_METHODS, DISPLAY_CURRENCIES } from "@/lib/domain/enums";

export const electricitySettingsSchema = z.object({
  miningWatts: z.number().positive().nullable(),
  baselineWatts: z.number().min(0).nullable(),
  pricePerKwh: z.number().positive().nullable(),
  miningHoursPerDay: z.number().min(0).max(24).nullable(),
  currency: z.enum(["GBP", "USD"]),
});
export type ElectricitySettings = z.infer<typeof electricitySettingsSchema>;

export const marketSettingsSchema = z.object({
  /** Creator royalty on PitBoys secondary sales. */
  royaltyRate: z.number().min(0).max(1),
  marketplaceFeeRate: z.number().min(0).max(1),
  /** Haircut applied to a floor ask to reach a realistic clearing price. */
  floorHaircut: z.number().min(0).max(1),
  /** Uniswap-style swap fee used in price-impact modelling. */
  swapFeeRate: z.number().min(0).max(1),
  /** Risk haircut on DERP revenue in the marginal mining decision. */
  tokenRiskHaircut: z.number().min(0).max(1),
  /** Annual return the NFT capital could earn elsewhere, for opportunity cost. */
  opportunityCostAnnualRate: z.number().min(0).max(5),
});
export type MarketSettings = z.infer<typeof marketSettingsSchema>;

export const accountingSettingsSchema = z.object({
  allocationMethod: z.enum(ALLOCATION_METHODS),
  /** Per-token weights for non-equal allocation. */
  allocationWeights: z.record(z.string(), z.number().min(0)),
  derpValuationMethod: z.enum(["SPOT", "EXECUTABLE", "AT_RECEIPT"]),
  recoveryHorizonDays: z.number().int().positive(),
});
export type AccountingSettings = z.infer<typeof accountingSettingsSchema>;

export const displaySettingsSchema = z.object({
  currency: z.enum(DISPLAY_CURRENCIES),
});
export type DisplaySettings = z.infer<typeof displaySettingsSchema>;

export const walletSettingsSchema = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  /** Manually confirmed DERP token, overriding automatic verification. */
  confirmedDerpToken: z.string().regex(/^0x[0-9a-fA-F]{40}$/).nullable(),
});
export type WalletSettings = z.infer<typeof walletSettingsSchema>;

export const SETTINGS_SCHEMAS = {
  electricity: electricitySettingsSchema,
  market: marketSettingsSchema,
  accounting: accountingSettingsSchema,
  display: displaySettingsSchema,
  wallet: walletSettingsSchema,
} as const;

export type SettingsKey = keyof typeof SETTINGS_SCHEMAS;
export const SETTINGS_KEYS = Object.keys(SETTINGS_SCHEMAS) as SettingsKey[];

export interface AllSettings {
  electricity: ElectricitySettings;
  market: MarketSettings;
  accounting: AccountingSettings;
  display: DisplaySettings;
  wallet: WalletSettings;
}

export const DEFAULT_SETTINGS: AllSettings = {
  electricity: {
    // Deliberately null: excluded and warned about, never assumed to be zero.
    miningWatts: null,
    baselineWatts: null,
    pricePerKwh: null,
    miningHoursPerDay: null,
    currency: "GBP",
  },
  market: {
    royaltyRate: 0.05,
    marketplaceFeeRate: 0.025,
    floorHaircut: 0.15,
    swapFeeRate: 0.003,
    tokenRiskHaircut: 0.25,
    opportunityCostAnnualRate: 0.05,
  },
  accounting: {
    allocationMethod: "EQUAL",
    allocationWeights: {},
    // Executable, not spot: the app never values a position at a price the
    // user could not actually get for it.
    derpValuationMethod: "EXECUTABLE",
    recoveryHorizonDays: 365,
  },
  display: {
    currency: "GBP",
  },
  wallet: {
    address: "0xF3f2906E6c18fEe22c4AA217889dB4DCEb0496Af",
    confirmedDerpToken: null,
  },
};

/** Parse a stored setting, falling back to the default if it is corrupt. */
export function parseSetting<K extends SettingsKey>(
  key: K,
  json: string | null | undefined,
): AllSettings[K] {
  if (!json) return DEFAULT_SETTINGS[key];
  try {
    const parsed = SETTINGS_SCHEMAS[key].safeParse(JSON.parse(json));
    return parsed.success ? (parsed.data as AllSettings[K]) : DEFAULT_SETTINGS[key];
  } catch {
    return DEFAULT_SETTINGS[key];
  }
}
