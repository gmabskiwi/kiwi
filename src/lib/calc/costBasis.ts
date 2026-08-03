/**
 * NFT cost-basis reconstruction.
 *
 * Rebuilds what each of the nine NFTs actually cost: purchase price,
 * marketplace fee, creator royalty, transaction gas, bridging and activation.
 *
 * Two rules drive the whole module:
 *
 *  1. A BRIDGE IS NOT AN ACQUISITION. A PitBoy appearing on Robinhood Chain
 *     with a token id already held on ApeChain is the same asset. It gets the
 *     bridge's gas as a cost component and nothing else — no second purchase
 *     price, no phantom tenth NFT.
 *
 *  2. BULK PURCHASES ARE ALLOCATED EXACTLY. A transaction that delivers four
 *     NFTs for one price splits that price across the four with a method the
 *     user can change. Splits are done in base units with a
 *     largest-remainder rule so the parts sum back to the original to the wei.
 *
 * Pure: no I/O, no database, no clock.
 */

import { splitByWeights, splitEqually } from "@/lib/domain/money";
import type { AllocationMethod, CostComponentKind, TxCategory } from "@/lib/domain/enums";
import { SUNK_COST_COMPONENT_KINDS } from "@/lib/domain/enums";

export interface CostBasisTxInput {
  hash: string;
  chainId: number;
  timestamp: Date;
  category: TxCategory;
  /** Native currency paid out by us in this transaction, base units. */
  valuePaidRaw: bigint;
  /** Gas paid, base units of the chain's native token. */
  gasCostRaw: bigint;
  nativeSymbol: "ETH" | "APE";
  /** Token ids delivered to us in this transaction. */
  tokenIdsIn: string[];
  /** Token ids that left us in this transaction. */
  tokenIdsOut: string[];
  /**
   * Native amounts routed to third parties inside the tx. Used to separate a
   * marketplace fee and a creator royalty from the seller's proceeds.
   */
  outgoingSplits?: { to: string; amountRaw: bigint; label: CostComponentKind }[];
}

export interface CostComponent {
  tokenId: string;
  kind: CostComponentKind;
  chainId: number;
  amountRaw: bigint;
  currencySymbol: "ETH" | "APE";
  txHash: string;
  at: Date;
  allocationMethod: AllocationMethod;
  allocationShare: number;
  note: string;
}

export interface AllocationOptions {
  method: AllocationMethod;
  /** Per-token weights for BY_RARITY / BY_TOKEN_PRICE / MANUAL. */
  weights?: Record<string, number>;
}

const DEFAULT_ALLOCATION: AllocationOptions = { method: "EQUAL" };

/**
 * Split an amount across token ids according to the allocation method.
 * Always sums back to `total` exactly.
 */
export function allocate(
  total: bigint,
  tokenIds: string[],
  options: AllocationOptions = DEFAULT_ALLOCATION,
): Map<string, { amount: bigint; share: number }> {
  const result = new Map<string, { amount: bigint; share: number }>();
  if (tokenIds.length === 0) return result;

  let parts: bigint[];
  if (options.method === "EQUAL" || !options.weights) {
    parts = splitEqually(total, tokenIds.length);
  } else {
    const weights = tokenIds.map((id) => options.weights?.[id] ?? 0);
    const allZero = weights.every((w) => w === 0);
    parts = allZero
      ? splitEqually(total, tokenIds.length)
      : splitByWeights(total, weights);
  }

  const totalNumber = total === 0n ? 0 : Number(total);
  tokenIds.forEach((id, index) => {
    const amount = parts[index] ?? 0n;
    result.set(id, {
      amount,
      share: totalNumber === 0 ? 1 / tokenIds.length : Number(amount) / totalNumber,
    });
  });
  return result;
}

/** Categories that bring an NFT in without it being an acquisition. */
const BRIDGE_IN: TxCategory = "BRIDGE_MINEBOY_TO_PITBOY";
const BRIDGE_OUT: TxCategory = "BRIDGE_PITBOY_TO_MINEBOY";

export interface BuildCostBasisOptions {
  allocation?: AllocationOptions;
  /**
   * Activation transactions are usually panel-level rather than per-NFT. When
   * an activation cannot be attributed to a specific token id it is spread
   * across the seats that were active, using the same allocation rule.
   */
  activatedTokenIds?: string[];
}

export interface CostBasisResult {
  components: CostComponent[];
  /** Token ids seen entering our ownership, in first-acquisition order. */
  acquiredTokenIds: string[];
  /** Token ids whose first appearance was a bridge, not a purchase. */
  bridgedInTokenIds: string[];
  /** Token ids disposed of. */
  disposedTokenIds: string[];
  warnings: string[];
}

/**
 * Build every attributable cost component for every NFT.
 */
export function buildCostBasis(
  transactions: CostBasisTxInput[],
  options: BuildCostBasisOptions = {},
): CostBasisResult {
  const allocation = options.allocation ?? DEFAULT_ALLOCATION;
  const components: CostComponent[] = [];
  const warnings: string[] = [];
  const acquiredTokenIds: string[] = [];
  const bridgedInTokenIds: string[] = [];
  const disposedTokenIds: string[] = [];
  /** Token ids we have already seen enter our ownership. */
  const owned = new Set<string>();

  const ordered = [...transactions].sort(
    (a, b) => a.timestamp.getTime() - b.timestamp.getTime(),
  );

  for (const tx of ordered) {
    const push = (
      tokenId: string,
      kind: CostComponentKind,
      amountRaw: bigint,
      share: number,
      note: string,
    ): void => {
      components.push({
        tokenId,
        kind,
        chainId: tx.chainId,
        amountRaw,
        currencySymbol: tx.nativeSymbol,
        txHash: tx.hash,
        at: tx.timestamp,
        allocationMethod: allocation.method,
        allocationShare: share,
        note,
      });
    };

    switch (tx.category) {
      case "NFT_PURCHASE":
      case "NFT_MINT": {
        if (tx.tokenIdsIn.length === 0) {
          warnings.push(
            `${tx.hash} is classified as an acquisition but delivered no token ids; no cost basis was created.`,
          );
          break;
        }

        // Separate explicit fee/royalty splits from the seller's proceeds so
        // they are not double-counted inside the purchase price.
        const splits = tx.outgoingSplits ?? [];
        const feeTotal = splits.reduce((sum, s) => sum + s.amountRaw, 0n);
        const purchasePrice =
          feeTotal > 0n && feeTotal <= tx.valuePaidRaw
            ? tx.valuePaidRaw - feeTotal
            : tx.valuePaidRaw;

        const priceAlloc = allocate(purchasePrice, tx.tokenIdsIn, allocation);
        const gasAlloc = allocate(tx.gasCostRaw, tx.tokenIdsIn, allocation);

        const isBulk = tx.tokenIdsIn.length > 1;
        for (const tokenId of tx.tokenIdsIn) {
          const price = priceAlloc.get(tokenId);
          const gas = gasAlloc.get(tokenId);
          if (price) {
            push(
              tokenId,
              "PURCHASE_PRICE",
              price.amount,
              price.share,
              isBulk
                ? `Allocated from a bulk purchase of ${tx.tokenIdsIn.length} NFTs using the ${allocation.method} method.`
                : `Paid in ${tx.category === "NFT_MINT" ? "the mint" : "the purchase"} transaction.`,
            );
          }
          if (gas && gas.amount > 0n) {
            push(
              tokenId,
              "GAS",
              gas.amount,
              gas.share,
              isBulk
                ? `Share of the gas for a purchase covering ${tx.tokenIdsIn.length} NFTs.`
                : "Gas for the acquisition transaction.",
            );
          }
          if (!owned.has(tokenId)) {
            owned.add(tokenId);
            acquiredTokenIds.push(tokenId);
          }
        }

        // Fees and royalties, allocated the same way.
        for (const split of splits) {
          const alloc = allocate(split.amountRaw, tx.tokenIdsIn, allocation);
          for (const tokenId of tx.tokenIdsIn) {
            const part = alloc.get(tokenId);
            if (part && part.amount > 0n) {
              push(
                tokenId,
                split.label,
                part.amount,
                part.share,
                `${split.label === "CREATOR_ROYALTY" ? "Creator royalty" : "Marketplace fee"} paid to ${split.to}.`,
              );
            }
          }
        }
        break;
      }

      case BRIDGE_IN: {
        // The asset already exists. Only the bridge's own cost is new.
        const ids = tx.tokenIdsIn;
        if (ids.length === 0) break;
        const gasAlloc = allocate(tx.gasCostRaw, ids, allocation);
        const feeAlloc = allocate(tx.valuePaidRaw, ids, allocation);
        for (const tokenId of ids) {
          const gas = gasAlloc.get(tokenId);
          const fee = feeAlloc.get(tokenId);
          if (gas && gas.amount > 0n) {
            push(tokenId, "BRIDGE_FEE", gas.amount, gas.share, "Gas for bridging in.");
          }
          if (fee && fee.amount > 0n) {
            push(
              tokenId,
              "BRIDGE_FEE",
              fee.amount,
              fee.share,
              "Bridge message fee paid in native currency.",
            );
          }
          if (!owned.has(tokenId)) {
            // First time we see it and it arrived by bridge: it was acquired
            // on the other chain. Record it as owned, but NOT as a purchase.
            owned.add(tokenId);
            acquiredTokenIds.push(tokenId);
            bridgedInTokenIds.push(tokenId);
            warnings.push(
              `Token #${tokenId} first appears as a bridge-in. Its purchase cost lives on the other chain — make sure ApeChain history is ingested, or the cost basis will be understated.`,
            );
          }
        }
        break;
      }

      case BRIDGE_OUT: {
        const ids = tx.tokenIdsOut;
        if (ids.length === 0) break;
        const gasAlloc = allocate(tx.gasCostRaw, ids, allocation);
        const feeAlloc = allocate(tx.valuePaidRaw, ids, allocation);
        for (const tokenId of ids) {
          const gas = gasAlloc.get(tokenId);
          const fee = feeAlloc.get(tokenId);
          if (gas && gas.amount > 0n) {
            push(tokenId, "BRIDGE_FEE", gas.amount, gas.share, "Gas for bridging out.");
          }
          if (fee && fee.amount > 0n) {
            push(tokenId, "BRIDGE_FEE", fee.amount, fee.share, "Bridge message fee.");
          }
        }
        // Deliberately NOT a disposal: the asset still belongs to us.
        break;
      }

      case "SEAT_ACTIVATION": {
        const targets =
          tx.tokenIdsIn.length > 0
            ? tx.tokenIdsIn
            : (options.activatedTokenIds ?? [...owned]);
        if (targets.length === 0) {
          warnings.push(
            `${tx.hash} is a seat activation but no seats could be attributed, so its cost is unallocated.`,
          );
          break;
        }
        const total = tx.valuePaidRaw + tx.gasCostRaw;
        const alloc = allocate(total, targets, allocation);
        for (const tokenId of targets) {
          const part = alloc.get(tokenId);
          if (part && part.amount > 0n) {
            push(
              tokenId,
              "ACTIVATION_FEE",
              part.amount,
              part.share,
              targets.length > 1
                ? `Panel activation cost spread across ${targets.length} seats.`
                : "Seat activation cost.",
            );
          }
        }
        break;
      }

      case "PANEL_CREATION":
      case "ANCHOR_ASSIGNMENT":
      case "SHADOW_CREATION": {
        const targets = options.activatedTokenIds ?? [...owned];
        if (targets.length === 0) break;
        const total = tx.valuePaidRaw + tx.gasCostRaw;
        const alloc = allocate(total, targets, allocation);
        for (const tokenId of targets) {
          const part = alloc.get(tokenId);
          if (part && part.amount > 0n) {
            push(
              tokenId,
              "SETUP_COST",
              part.amount,
              part.share,
              `One-off setup (${tx.category.toLowerCase().replace(/_/g, " ")}) spread across ${targets.length} seats.`,
            );
          }
        }
        break;
      }

      case "NFT_SALE": {
        for (const tokenId of tx.tokenIdsOut) {
          owned.delete(tokenId);
          disposedTokenIds.push(tokenId);
        }
        break;
      }

      default:
        break;
    }
  }

  return {
    components,
    acquiredTokenIds,
    bridgedInTokenIds,
    disposedTokenIds,
    warnings,
  };
}

/** Total cost basis for one token id, in base units, split by currency. */
export function totalCostBasis(
  components: CostComponent[],
  tokenId: string,
): Record<"ETH" | "APE", bigint> {
  const totals: Record<"ETH" | "APE", bigint> = { ETH: 0n, APE: 0n };
  for (const component of components) {
    if (component.tokenId !== tokenId) continue;
    totals[component.currencySymbol] += component.amountRaw;
  }
  return totals;
}

/**
 * Sunk portion of the cost basis — everything that is already spent and must
 * NOT influence the marginal "keep mining?" decision.
 */
export function sunkCostBasis(
  components: CostComponent[],
  tokenId?: string,
): Record<"ETH" | "APE", bigint> {
  const totals: Record<"ETH" | "APE", bigint> = { ETH: 0n, APE: 0n };
  for (const component of components) {
    if (tokenId !== undefined && component.tokenId !== tokenId) continue;
    if (!SUNK_COST_COMPONENT_KINDS.includes(component.kind)) continue;
    totals[component.currencySymbol] += component.amountRaw;
  }
  return totals;
}

/** Group components by token id, for the NFTs page. */
export function groupComponentsByToken(
  components: CostComponent[],
): Map<string, CostComponent[]> {
  const map = new Map<string, CostComponent[]>();
  for (const component of components) {
    const bucket = map.get(component.tokenId);
    if (bucket) bucket.push(component);
    else map.set(component.tokenId, [component]);
  }
  return map;
}
