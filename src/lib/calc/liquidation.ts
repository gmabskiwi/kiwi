/**
 * Executable exit values for DERP and for the NFTs.
 *
 * The distinction this module exists to enforce: a QUOTED price is not
 * PROCEEDS. Selling the whole DERP balance moves the pool; a floor listing is
 * an ask nobody has agreed to pay. Both are haircut here, explicitly and
 * testably, so the recommendation engine never reasons from a number the user
 * could not actually realise.
 */

import { isKnown, estimated, unavailable, type Measured } from "@/lib/domain/provenance";
import { CREATOR_ROYALTY_RATE, DEFAULT_MARKETPLACE_FEE_RATE } from "@/lib/config/protocol";

// ---------------------------------------------------------------------------
// DERP
// ---------------------------------------------------------------------------

export interface SwapQuote {
  /** Fraction of the balance being sold, 0..1. */
  fraction: number;
  /** DERP sold. */
  derpAmount: number;
  /** Naive value at spot — what a portfolio tracker would show. */
  notionalUsd: number;
  /** What the sale would actually realise after impact and fees. */
  proceedsUsd: Measured<number>;
  /** Price impact as a fraction, 0..1. */
  priceImpact: Measured<number>;
  /** Realised price per DERP after impact and fees. */
  executionPriceUsd: Measured<number>;
  /** Shortfall against the naive notional. */
  slippageUsd: Measured<number>;
}

export interface DerpLiquidityInput {
  balance: number;
  spotUsd: Measured<number>;
  /** Total pool TVL in USD across both sides. */
  poolLiquidityUsd: Measured<number>;
  /** Swap fee as a fraction. Uniswap v2 style default. */
  swapFeeRate?: number;
}

/**
 * Constant-product price impact.
 *
 * Model: a pool with TVL `L` holds about `L/2` of value on each side. Selling
 * `V` USD of notional into it returns `y·V/(x+V)` where `x = y = L/2`, i.e.
 * `V / (1 + 2V/L)`, then the swap fee. Selling a size comparable to the pool
 * therefore realises dramatically less than spot — which is exactly the effect
 * a "balance × price" figure hides.
 *
 * Without a liquidity figure this returns `unavailable`. It does NOT fall back
 * to assuming zero impact, because that assumption is the dangerous one.
 */
export function quoteDerpSale(input: DerpLiquidityInput, fraction: number): SwapQuote {
  const feeRate = input.swapFeeRate ?? 0.003;
  const derpAmount = input.balance * fraction;

  if (!isKnown(input.spotUsd)) {
    const reason = "DERP spot price unavailable, so no sale proceeds can be estimated.";
    return {
      fraction,
      derpAmount,
      notionalUsd: 0,
      proceedsUsd: unavailable<number>(reason),
      priceImpact: unavailable<number>(reason),
      executionPriceUsd: unavailable<number>(reason),
      slippageUsd: unavailable<number>(reason),
    };
  }

  const notionalUsd = derpAmount * input.spotUsd.value;

  if (!isKnown(input.poolLiquidityUsd) || input.poolLiquidityUsd.value <= 0) {
    const reason =
      "Pool liquidity is unknown, so price impact cannot be estimated. The naive value below assumes zero slippage and is almost certainly too high for a large sale.";
    return {
      fraction,
      derpAmount,
      notionalUsd,
      proceedsUsd: unavailable<number>(reason),
      priceImpact: unavailable<number>(reason),
      executionPriceUsd: unavailable<number>(reason),
      slippageUsd: unavailable<number>(reason),
    };
  }

  const liquidity = input.poolLiquidityUsd.value;
  const grossProceeds = notionalUsd / (1 + (2 * notionalUsd) / liquidity);
  const proceeds = grossProceeds * (1 - feeRate);
  const impact = notionalUsd > 0 ? 1 - grossProceeds / notionalUsd : 0;

  const confidence = notionalUsd > liquidity * 0.25 ? "LOW" : "MEDIUM";
  const note = `Constant-product estimate: selling ${derpAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })} DERP (${notionalUsd.toFixed(2)} USD notional) into a pool with ${liquidity.toFixed(0)} USD of liquidity.`;

  return {
    fraction,
    derpAmount,
    notionalUsd,
    proceedsUsd: estimated(proceeds, confidence, note),
    priceImpact: estimated(impact, confidence, note),
    executionPriceUsd:
      derpAmount > 0
        ? estimated(proceeds / derpAmount, confidence, note)
        : unavailable<number>("Nothing to sell."),
    slippageUsd: estimated(notionalUsd - proceeds, confidence, note),
  };
}

export const DEFAULT_SALE_FRACTIONS = [0.1, 0.25, 0.5, 1] as const;

export function quoteDerpLadder(
  input: DerpLiquidityInput,
  fractions: readonly number[] = DEFAULT_SALE_FRACTIONS,
): SwapQuote[] {
  return fractions.map((fraction) => quoteDerpSale(input, fraction));
}

// ---------------------------------------------------------------------------
// NFTs
// ---------------------------------------------------------------------------

export interface NftLiquidationInput {
  /** Best standing collection-wide bid — the instant-sale price. */
  bestOfferNative: Measured<number>;
  /** Lowest ask. An aspiration, not proceeds. */
  floorNative: Measured<number>;
  /** Token-specific offer, when one exists. */
  tokenOfferNative?: Measured<number>;
  royaltyRate?: number;
  marketplaceFeeRate?: number;
  /** Haircut applied to a floor-derived value to reach a realistic clearing price. */
  floorHaircut?: number;
  /** Gas to execute the sale, in native units. */
  gasNative?: number;
}

export interface NftLiquidationValue {
  /** Which input the value came from, so the user can judge it. */
  basis: "TOKEN_OFFER" | "COLLECTION_OFFER" | "FLOOR_HAIRCUT" | "NONE";
  grossNative: Measured<number>;
  royaltyNative: Measured<number>;
  marketplaceFeeNative: Measured<number>;
  gasNative: number;
  netNative: Measured<number>;
  /** How likely this is to execute quickly. */
  liquidityRisk: "LOW" | "MEDIUM" | "HIGH";
  explanation: string;
}

/**
 * Conservative net proceeds from selling one NFT.
 *
 * Preference order is deliberate: a token-specific offer beats a collection
 * offer, and both beat the floor. A floor-derived value gets an extra haircut
 * AND is marked HIGH liquidity risk, because clearing at the floor requires
 * finding a buyer, not accepting one.
 */
export function valueNftLiquidation(input: NftLiquidationInput): NftLiquidationValue {
  const royaltyRate = input.royaltyRate ?? CREATOR_ROYALTY_RATE;
  const feeRate = input.marketplaceFeeRate ?? DEFAULT_MARKETPLACE_FEE_RATE;
  const haircut = input.floorHaircut ?? 0.15;
  const gas = input.gasNative ?? 0;

  let basis: NftLiquidationValue["basis"] = "NONE";
  let gross: Measured<number> | null = null;
  let liquidityRisk: NftLiquidationValue["liquidityRisk"] = "HIGH";
  let explanation = "";

  if (input.tokenOfferNative && isKnown(input.tokenOfferNative)) {
    basis = "TOKEN_OFFER";
    gross = input.tokenOfferNative;
    liquidityRisk = "LOW";
    explanation =
      "Based on a standing offer for this specific token, which can be accepted immediately.";
  } else if (isKnown(input.bestOfferNative)) {
    basis = "COLLECTION_OFFER";
    gross = input.bestOfferNative;
    liquidityRisk = "LOW";
    explanation =
      "Based on the best collection-wide bid, which can be accepted immediately.";
  } else if (isKnown(input.floorNative)) {
    basis = "FLOOR_HAIRCUT";
    gross = estimated(
      input.floorNative.value * (1 - haircut),
      "LOW",
      `Floor ask of ${input.floorNative.value} reduced by ${(haircut * 100).toFixed(0)}% because a listing is an asking price, not agreed proceeds.`,
    );
    liquidityRisk = "HIGH";
    explanation = `No standing bid was found, so this is the floor ASK less a ${(haircut * 100).toFixed(0)}% haircut. Realising it requires finding a buyer and may take days or not happen at this level at all.`;
  }

  if (!gross || !isKnown(gross)) {
    const reason =
      "No offer and no floor could be retrieved, so a liquidation value cannot be estimated. Set a manual floor override in Settings if you want this included.";
    return {
      basis: "NONE",
      grossNative: unavailable<number>(reason),
      royaltyNative: unavailable<number>(reason),
      marketplaceFeeNative: unavailable<number>(reason),
      gasNative: gas,
      netNative: unavailable<number>(reason),
      liquidityRisk: "HIGH",
      explanation: reason,
    };
  }

  const royalty = gross.value * royaltyRate;
  const fee = gross.value * feeRate;
  const net = gross.value - royalty - fee - gas;

  return {
    basis,
    grossNative: gross,
    royaltyNative: estimated(royalty, "MEDIUM", `${(royaltyRate * 100).toFixed(1)}% creator royalty.`),
    marketplaceFeeNative: estimated(fee, "MEDIUM", `${(feeRate * 100).toFixed(1)}% marketplace fee.`),
    gasNative: gas,
    netNative: estimated(
      net,
      basis === "FLOOR_HAIRCUT" ? "LOW" : "MEDIUM",
      `${gross.value.toFixed(4)} gross less ${(royaltyRate * 100).toFixed(1)}% royalty, ${(feeRate * 100).toFixed(1)}% marketplace fee and ${gas} gas.`,
    ),
    liquidityRisk,
    explanation,
  };
}

/**
 * Selling the anchor is not the same as selling any other NFT.
 *
 * Per the dashboard warning, transferring the anchor deactivates every paid
 * activation, and they only come back if the anchor returns. The sale must
 * therefore be charged for the reactivation of every affected seat plus the
 * mining lost while they are down, and credited only if another owned NFT can
 * take over as anchor.
 */
export interface AnchorSaleInput {
  /** Net proceeds from selling the anchor itself. */
  netProceedsUsd: Measured<number>;
  /** Seats that would be deactivated by the transfer. */
  affectedSeats: number;
  /** Cost to reactivate one seat, USD. */
  reactivationCostPerSeatUsd: Measured<number>;
  /** Hours of mining lost while re-establishing the panel. */
  downtimeHours: number;
  /** Net profit per seat per hour while mining, USD. */
  netProfitPerSeatHourUsd: Measured<number>;
  /** Can another owned NFT take over as anchor? */
  replacementAnchorAvailable: boolean;
  /** Cost of installing the replacement anchor, USD. */
  replacementAnchorCostUsd?: Measured<number>;
}

export interface AnchorSaleAnalysis {
  netProceedsUsd: Measured<number>;
  reactivationCostUsd: Measured<number>;
  downtimeCostUsd: Measured<number>;
  replacementCostUsd: Measured<number>;
  netEffectUsd: Measured<number>;
  /** True when the sale destroys more value than it raises. */
  destroysValue: boolean | null;
  warnings: string[];
}

export function analyseAnchorSale(input: AnchorSaleInput): AnchorSaleAnalysis {
  const warnings: string[] = [
    "Transferring this anchor may deactivate all paid seats. They reactivate only if the anchor returns.",
  ];

  const reactivation: Measured<number> = isKnown(input.reactivationCostPerSeatUsd)
    ? estimated(
        input.reactivationCostPerSeatUsd.value * input.affectedSeats,
        "MEDIUM",
        `${input.affectedSeats} seat(s) would need paying for again at ${input.reactivationCostPerSeatUsd.value.toFixed(2)} USD each.`,
      )
    : unavailable<number>(
        "No activation cost has been observed on chain, so the cost of re-hiring the deactivated seats is unknown. This makes any anchor-sale estimate unreliable.",
      );

  const downtime: Measured<number> = isKnown(input.netProfitPerSeatHourUsd)
    ? estimated(
        input.netProfitPerSeatHourUsd.value * input.affectedSeats * input.downtimeHours,
        "LOW",
        `${input.affectedSeats} seat(s) idle for ${input.downtimeHours}h.`,
      )
    : unavailable<number>("Net profit per seat-hour is unknown, so downtime cannot be costed.");

  const replacement: Measured<number> = input.replacementAnchorAvailable
    ? (input.replacementAnchorCostUsd ??
      estimated(0, "LOW", "Assumed no extra cost to promote an owned NFT to anchor."))
    : unavailable<number>(
        "No replacement anchor is available among the remaining NFTs, so the panel may not be re-establishable at all after the sale.",
      );

  if (!input.replacementAnchorAvailable) {
    warnings.push(
      "No other owned NFT was identified as a possible replacement anchor. Selling #2732 may end the mining operation entirely, not merely interrupt it.",
    );
  }

  const parts = [input.netProceedsUsd, reactivation, downtime, replacement];
  const missing = parts.filter((p) => !isKnown(p));
  if (missing.length > 0) {
    return {
      netProceedsUsd: input.netProceedsUsd,
      reactivationCostUsd: reactivation,
      downtimeCostUsd: downtime,
      replacementCostUsd: replacement,
      netEffectUsd: unavailable<number>(
        `Cannot value an anchor sale: ${missing.map((m) => m.note ?? "missing input").join(" ")}`,
      ),
      destroysValue: null,
      warnings,
    };
  }

  const netEffect =
    (input.netProceedsUsd.value as number) -
    (reactivation.value as number) -
    (downtime.value as number) -
    (replacement.value as number);

  return {
    netProceedsUsd: input.netProceedsUsd,
    reactivationCostUsd: reactivation,
    downtimeCostUsd: downtime,
    replacementCostUsd: replacement,
    netEffectUsd: estimated(
      netEffect,
      "LOW",
      "Sale proceeds less reactivation, downtime and replacement-anchor costs.",
    ),
    destroysValue: netEffect < 0,
    warnings,
  };
}
