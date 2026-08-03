/**
 * Deterministic transaction classifier.
 *
 * Design rules:
 *  1. STRUCTURE FIRST. A category is chosen from what actually moved — token
 *     transfers, native value, mint/burn addresses, the registry purpose of
 *     the counterparty contract. Method names are only ever corroboration.
 *  2. Every verdict carries `signals`: the named facts that fired. The UI
 *     shows them so the user can audit any call.
 *  3. Pure and synchronous. No I/O, no clock, no randomness — the same input
 *     always produces the same output, which is what makes it testable.
 *  4. Bridges are never purchases or sales. A PitBoy appearing from the zero
 *     address with a token id we already own on ApeChain is a bridge, and it
 *     is recognised as one before any mint/purchase rule can claim it.
 */

import { ZERO_ADDRESS, matchMethodKeyword } from "@/lib/config/protocol";
import type { Confidence, ContractPurpose, TxCategory } from "@/lib/domain/enums";
import type { NormalizedTx } from "@/lib/ingest/normalize";

export const CLASSIFIER_VERSION = "1";

export interface ClassifierContext {
  /** Lowercase addresses we consider "ours" (main + verified shadows). */
  ownedAddresses: Set<string>;
  /** The main wallet, lowercase. */
  mainWallet: string;
  /** address -> purpose, from the evidence-backed contract registry. */
  contractPurposes: Map<string, ContractPurpose>;
  /** The VERIFIED DERP token address, or null if verification has not passed. */
  derpToken: string | null;
  /** NFT contracts belonging to the MineBoy/PitBoy family, by chain. */
  nftContracts: Set<string>;
  /**
   * Token ids we already own somewhere in the family. Used to tell a bridge
   * mint from a genuine new acquisition.
   */
  knownTokenIds: Set<string>;
  /** Addresses proven to be shadow/delegate accounts. */
  shadowAddresses: Set<string>;
}

export interface Signal {
  kind: string;
  detail: string;
}

export interface ClassificationResult {
  category: TxCategory;
  confidence: Confidence;
  explanation: string;
  signals: Signal[];
}

export function emptyContext(overrides: Partial<ClassifierContext> = {}): ClassifierContext {
  return {
    ownedAddresses: new Set(),
    mainWallet: "",
    contractPurposes: new Map(),
    derpToken: null,
    nftContracts: new Set(),
    knownTokenIds: new Set(),
    shadowAddresses: new Set(),
    ...overrides,
  };
}

function purposeOf(ctx: ClassifierContext, address: string | null): ContractPurpose | null {
  if (!address) return null;
  return ctx.contractPurposes.get(address.toLowerCase()) ?? null;
}

function isOurs(ctx: ClassifierContext, address: string | null | undefined): boolean {
  return address !== null && address !== undefined && ctx.ownedAddresses.has(address.toLowerCase());
}

const STONKPIT_PURPOSES: ReadonlySet<ContractPurpose> = new Set<ContractPurpose>([
  "MINING_PANEL",
  "MINING_CONTROLLER",
  "SHIFT_MANAGER",
  "GAS_TANK",
  "SHADOW_FACTORY",
  "PITBOYS_NFT",
  "MINEBOYS_NFT",
  "SHADOWBOYS_NFT",
  "DERP_TOKEN",
]);

/**
 * Classify one transaction.
 */
export function classifyTransaction(
  tx: NormalizedTx,
  ctx: ClassifierContext,
): ClassificationResult {
  const signals: Signal[] = [];
  const toPurpose = purposeOf(ctx, tx.toAddress);
  const keywords = matchMethodKeyword(tx.methodName);

  if (toPurpose) {
    signals.push({
      kind: "counterparty-purpose",
      detail: `Called a contract registered as ${toPurpose}`,
    });
  }
  if (tx.methodName) {
    signals.push({ kind: "method", detail: `Method: ${tx.methodName}` });
  }
  if (ctx.shadowAddresses.has(tx.fromAddress)) {
    signals.push({
      kind: "actor",
      detail: "Sent by a verified shadow/delegate address, not the main wallet",
    });
  }

  // A reverted transaction moved nothing. It must be checked BEFORE any
  // value-movement or protocol rule, otherwise a failed seat activation would
  // be booked as a real activation cost that was never actually paid.
  if (!tx.success) {
    signals.push({ kind: "status", detail: "Transaction reverted; only gas was spent" });
    return result(
      "GAS_EXPENSE",
      "HIGH",
      "The transaction failed, so nothing moved and its only economic effect was the gas paid.",
      signals,
    );
  }

  const nftTransfers = tx.transfers.filter(
    (t) => (t.standard === "ERC721" || t.standard === "ERC1155") && t.tokenId !== null,
  );
  const familyNftTransfers = nftTransfers.filter((t) => ctx.nftContracts.has(t.tokenAddress));
  const derpTransfers = ctx.derpToken
    ? tx.transfers.filter((t) => t.standard === "ERC20" && t.tokenAddress === ctx.derpToken)
    : [];

  // -------------------------------------------------------------------------
  // 1. Bridges. Checked BEFORE mint/purchase so a bridge-in can never be
  //    double-counted as buying a tenth NFT.
  // -------------------------------------------------------------------------
  const bridgeResult = classifyBridge(tx, ctx, familyNftTransfers, signals);
  if (bridgeResult) return bridgeResult;

  // -------------------------------------------------------------------------
  // 2. NFT movements
  // -------------------------------------------------------------------------
  if (nftTransfers.length > 0) {
    const nftResult = classifyNft(tx, ctx, nftTransfers, signals);
    if (nftResult) return nftResult;
  }

  // -------------------------------------------------------------------------
  // 3. DERP token movements (only when the token has been VERIFIED)
  // -------------------------------------------------------------------------
  if (derpTransfers.length > 0) {
    const derpResult = classifyDerp(tx, ctx, derpTransfers, signals, keywords);
    if (derpResult) return derpResult;
  }

  // -------------------------------------------------------------------------
  // 4. StonkPit protocol interactions
  // -------------------------------------------------------------------------
  if (toPurpose && STONKPIT_PURPOSES.has(toPurpose)) {
    return classifyProtocol(tx, ctx, toPurpose, keywords, signals);
  }

  // -------------------------------------------------------------------------
  // 5. Fallbacks
  // -------------------------------------------------------------------------
  if (toPurpose === "GAS_TANK") {
    return result(
      tx.valueWei > 0n ? "GAS_TANK_DEPOSIT" : "GAS_TANK_WITHDRAWAL",
      "MEDIUM",
      "Interaction with the registered gas-tank contract.",
      signals,
    );
  }

  if (tx.transfers.length === 0 && tx.valueWei === 0n) {
    signals.push({
      kind: "no-value-movement",
      detail: "No token transfers and no native value moved",
    });
    return result(
      "GAS_EXPENSE",
      "MEDIUM",
      "No value moved — an approval or state-setting call whose only cost is gas.",
      signals,
    );
  }

  if (toPurpose !== null || isStonkPitAdjacent(ctx, tx)) {
    return result(
      "UNCLASSIFIED_STONKPIT",
      "LOW",
      "Touches a StonkPit-adjacent contract but no rule matched. Review and correct if needed.",
      signals,
    );
  }

  return result(
    "UNRELATED",
    "MEDIUM",
    "No StonkPit contract, DERP token or tracked NFT was involved.",
    signals,
  );
}

// ---------------------------------------------------------------------------
// Rule groups
// ---------------------------------------------------------------------------

function classifyBridge(
  tx: NormalizedTx,
  ctx: ClassifierContext,
  familyNftTransfers: NormalizedTx["transfers"],
  signals: Signal[],
): ClassificationResult | null {
  if (familyNftTransfers.length === 0) return null;

  const toPurpose = purposeOf(ctx, tx.toAddress);
  const bridgeContractInvolved =
    toPurpose === "BRIDGE" ||
    tx.logs.some((log) => purposeOf(ctx, log.address) === "BRIDGE");
  const keywords = matchMethodKeyword(tx.methodName);
  const bridgeKeyword = keywords.includes("bridge");

  const inbound = familyNftTransfers.filter(
    (t) => isOurs(ctx, t.toAddress) && t.fromAddress === ZERO_ADDRESS,
  );
  const outbound = familyNftTransfers.filter(
    (t) => isOurs(ctx, t.fromAddress) && t.toAddress === ZERO_ADDRESS,
  );

  // A mint of a token id we ALREADY hold in this family is, by definition, the
  // same asset arriving on a new chain — not a new purchase.
  const inboundKnownId = inbound.filter(
    (t) => t.tokenId !== null && ctx.knownTokenIds.has(t.tokenId),
  );

  if (inbound.length > 0 && (bridgeContractInvolved || bridgeKeyword || inboundKnownId.length > 0)) {
    if (inboundKnownId.length > 0) {
      signals.push({
        kind: "bridge-same-token-id",
        detail: `Token id(s) ${inboundKnownId
          .map((t) => `#${t.tokenId}`)
          .join(", ")} are already owned in this family, so this is the same asset arriving, not a new one`,
      });
    }
    if (bridgeContractInvolved) {
      signals.push({ kind: "bridge-contract", detail: "A registered bridge contract took part" });
    }
    if (bridgeKeyword) {
      signals.push({ kind: "bridge-method", detail: "Method name indicates a bridge send/receive" });
    }
    return result(
      "BRIDGE_MINEBOY_TO_PITBOY",
      inboundKnownId.length > 0 || bridgeContractInvolved ? "HIGH" : "MEDIUM",
      "NFT arrived by bridge with the same token id. Counted as a move, never as an acquisition, so no second cost basis is created.",
      signals,
    );
  }

  if (outbound.length > 0 && (bridgeContractInvolved || bridgeKeyword)) {
    signals.push({
      kind: "bridge-burn",
      detail: "NFT burned/locked on this chain as part of a bridge send",
    });
    return result(
      "BRIDGE_PITBOY_TO_MINEBOY",
      bridgeContractInvolved ? "HIGH" : "MEDIUM",
      "NFT bridged back out. Counted as a move, never as a sale, so no disposal proceeds are recorded.",
      signals,
    );
  }

  return null;
}

function classifyNft(
  tx: NormalizedTx,
  ctx: ClassifierContext,
  nftTransfers: NormalizedTx["transfers"],
  signals: Signal[],
): ClassificationResult | null {
  const inbound = nftTransfers.filter((t) => isOurs(ctx, t.toAddress));
  const outbound = nftTransfers.filter((t) => isOurs(ctx, t.fromAddress));

  // Native value we actually paid out of our own address in this tx.
  const paidOut = tx.fromAddress === ctx.mainWallet || isOurs(ctx, tx.fromAddress)
    ? tx.valueWei
    : 0n;
  // Native value that came back to us (sale proceeds arrive as internal txs).
  const receivedIn = tx.internalTransfers
    .filter((t) => isOurs(ctx, t.to))
    .reduce((sum, t) => sum + t.valueWei, 0n);

  if (inbound.length > 0) {
    const fromZero = inbound.every((t) => t.fromAddress === ZERO_ADDRESS);
    if (fromZero) {
      signals.push({ kind: "mint", detail: "NFT came from the zero address (a mint)" });
      if (paidOut > 0n) {
        signals.push({
          kind: "value-out",
          detail: `Paid ${paidOut} wei of native currency in the same transaction`,
        });
      }
      return result(
        "NFT_MINT",
        "HIGH",
        paidOut > 0n
          ? "Minted directly from the contract, with native currency paid in the same transaction."
          : "Minted directly from the contract with no native payment recorded on this transaction.",
        signals,
      );
    }
    if (paidOut > 0n || receivedIn === 0n) {
      signals.push({
        kind: "inbound-nft",
        detail: `Received ${inbound.length} NFT(s) from another address`,
      });
      if (paidOut > 0n) {
        signals.push({
          kind: "value-out",
          detail: `Paid ${paidOut} wei of native currency`,
        });
        return result(
          "NFT_PURCHASE",
          "HIGH",
          "NFT received while native currency was paid out — a purchase.",
          signals,
        );
      }
      return result(
        "NFT_TRANSFER",
        "MEDIUM",
        "NFT received with no native payment on this transaction. If it was bought with an ERC-20 or paid for separately, correct the classification.",
        signals,
      );
    }
  }

  if (outbound.length > 0) {
    if (outbound.every((t) => t.toAddress === ZERO_ADDRESS)) {
      signals.push({ kind: "burn", detail: "NFT sent to the zero address (a burn)" });
      return result(
        "NFT_TRANSFER",
        "MEDIUM",
        "NFT burned. Not treated as a sale because no proceeds were received.",
        signals,
      );
    }
    if (receivedIn > 0n) {
      signals.push({
        kind: "value-in",
        detail: `Received ${receivedIn} wei of native currency in internal transfers`,
      });
      return result(
        "NFT_SALE",
        "HIGH",
        "NFT left the wallet while native currency came back — a sale.",
        signals,
      );
    }
    signals.push({ kind: "outbound-nft", detail: "NFT left the wallet with no proceeds seen" });
    return result(
      "NFT_TRANSFER",
      "MEDIUM",
      "NFT transferred out with no proceeds detected on this transaction.",
      signals,
    );
  }

  return null;
}

function classifyDerp(
  tx: NormalizedTx,
  ctx: ClassifierContext,
  derpTransfers: NormalizedTx["transfers"],
  signals: Signal[],
  keywords: ReturnType<typeof matchMethodKeyword>,
): ClassificationResult | null {
  const inbound = derpTransfers.filter((t) => isOurs(ctx, t.toAddress));
  const outbound = derpTransfers.filter((t) => isOurs(ctx, t.fromAddress));

  const counterpartyPurposes = new Set(
    derpTransfers
      .flatMap((t) => [purposeOf(ctx, t.fromAddress), purposeOf(ctx, t.toAddress)])
      .filter((p): p is ContractPurpose => p !== null),
  );
  const dexInvolved =
    counterpartyPurposes.has("DEX_POOL") ||
    counterpartyPurposes.has("DEX_ROUTER") ||
    purposeOf(ctx, tx.toAddress) === "DEX_ROUTER" ||
    purposeOf(ctx, tx.toAddress) === "DEX_POOL";

  if (inbound.length > 0) {
    const fromZero = inbound.every((t) => t.fromAddress === ZERO_ADDRESS);
    if (fromZero) {
      signals.push({
        kind: "derp-mint",
        detail: "DERP minted from the zero address straight to us — a print",
      });
      return result(
        "DERP_PRINT",
        "HIGH",
        "DERP was newly minted to the wallet. This is mining revenue, not a purchase.",
        signals,
      );
    }
    if (dexInvolved) {
      signals.push({ kind: "dex", detail: "A registered DEX pool/router was the counterparty" });
      return result("DERP_PURCHASE", "HIGH", "DERP bought from a DEX.", signals);
    }
    if (keywords.includes("claim")) {
      signals.push({ kind: "claim-method", detail: "Method name indicates a claim/harvest" });
      return result(
        "DERP_CLAIM",
        "HIGH",
        "DERP claimed from the protocol into the wallet.",
        signals,
      );
    }
    const fromProtocol = inbound.some((t) => {
      const purpose = purposeOf(ctx, t.fromAddress);
      return purpose !== null && STONKPIT_PURPOSES.has(purpose);
    });
    if (fromProtocol) {
      signals.push({ kind: "from-protocol", detail: "DERP came from a StonkPit contract" });
      return result(
        "DERP_PRINT",
        "MEDIUM",
        "DERP arrived from a StonkPit contract — treated as mining revenue.",
        signals,
      );
    }
    signals.push({ kind: "derp-in", detail: "DERP received from an unregistered address" });
    return result(
      "DERP_CLAIM",
      "LOW",
      "DERP received but the sender is not a registered contract. Review and correct if this was a purchase or a gift.",
      signals,
    );
  }

  if (outbound.length > 0) {
    if (dexInvolved || keywords.includes("swap")) {
      signals.push({
        kind: dexInvolved ? "dex" : "swap-method",
        detail: dexInvolved
          ? "DERP sent to a registered DEX pool/router"
          : "Method name indicates a swap",
      });
      return result(
        "DERP_SALE",
        dexInvolved ? "HIGH" : "MEDIUM",
        "DERP sold/swapped. Proceeds and fees feed realized profit.",
        signals,
      );
    }
    const toProtocol = outbound.some((t) => {
      const purpose = purposeOf(ctx, t.toAddress);
      return purpose !== null && STONKPIT_PURPOSES.has(purpose);
    });
    if (toProtocol) {
      signals.push({ kind: "to-protocol", detail: "DERP sent back to a StonkPit contract" });
      return result(
        "MINING_FEE",
        "MEDIUM",
        "DERP paid back to the protocol — treated as a mining fee.",
        signals,
      );
    }
    signals.push({ kind: "derp-out", detail: "DERP left the wallet to an unregistered address" });
    return result(
      "DERP_SALE",
      "LOW",
      "DERP left the wallet but no DEX was identified. Review — this may be a transfer rather than a sale.",
      signals,
    );
  }

  return null;
}

function classifyProtocol(
  tx: NormalizedTx,
  ctx: ClassifierContext,
  purpose: ContractPurpose,
  keywords: ReturnType<typeof matchMethodKeyword>,
  signals: Signal[],
): ClassificationResult {
  const paid = tx.valueWei > 0n;
  if (paid) {
    signals.push({ kind: "value-out", detail: `Paid ${tx.valueWei} wei to the contract` });
  }

  // Structural context (which contract) plus method family. Confidence is HIGH
  // only when BOTH agree; a keyword alone never gets above MEDIUM.
  const agree = (expected: ContractPurpose[]): Confidence =>
    expected.includes(purpose) ? "HIGH" : "MEDIUM";

  if (keywords.includes("shadow")) {
    return result(
      "SHADOW_CREATION",
      agree(["SHADOW_FACTORY", "MINING_CONTROLLER"]),
      "Creates or configures the shadow/delegate account that submits mining work on the wallet's behalf.",
      signals,
    );
  }
  if (keywords.includes("anchor")) {
    return result(
      "ANCHOR_ASSIGNMENT",
      agree(["MINING_PANEL", "MINING_CONTROLLER"]),
      "Assigns or changes the panel anchor. Changing the anchor can deactivate every paid seat.",
      signals,
    );
  }
  if (keywords.includes("panel")) {
    return result(
      "PANEL_CREATION",
      agree(["MINING_PANEL"]),
      "Creates or configures the mining panel itself.",
      signals,
    );
  }
  if (keywords.includes("deactivation")) {
    return result(
      "SEAT_DEACTIVATION",
      agree(["MINING_PANEL", "MINING_CONTROLLER"]),
      "Releases a seat from the panel.",
      signals,
    );
  }
  if (keywords.includes("activation")) {
    return result(
      "SEAT_ACTIVATION",
      agree(["MINING_PANEL", "MINING_CONTROLLER"]),
      "Activates (hires) a seat. This is a one-off capital cost tied to panel/anchor state, separate from the per-shift cost of mining.",
      signals,
    );
  }
  if (keywords.includes("gasTank")) {
    return result(
      tx.valueWei > 0n ? "GAS_TANK_DEPOSIT" : "GAS_TANK_WITHDRAWAL",
      agree(["GAS_TANK", "MINING_CONTROLLER"]),
      "Funds or drains the gas tank that pays for automated mining transactions.",
      signals,
    );
  }
  if (keywords.includes("shiftEnd")) {
    return result(
      "SHIFT_COMPLETION",
      agree(["SHIFT_MANAGER", "MINING_CONTROLLER"]),
      "Completes a mining shift.",
      signals,
    );
  }
  if (keywords.includes("shiftStart")) {
    return result(
      "SHIFT_START",
      agree(["SHIFT_MANAGER", "MINING_CONTROLLER"]),
      "Clocks activated seats in to start a shift. The fee paid here is a marginal cost of mining, not a sunk cost.",
      signals,
    );
  }
  if (keywords.includes("proof")) {
    return result(
      "MINING_PROOF",
      agree(["MINING_CONTROLLER", "SHIFT_MANAGER"]),
      "Submits proof-of-work to the mining contract. These accumulate ticks toward the next print.",
      signals,
    );
  }
  if (keywords.includes("print")) {
    return result(
      "DERP_PRINT",
      agree(["MINING_CONTROLLER"]),
      "Triggers a DERP print — the reward event for accumulated work.",
      signals,
    );
  }
  if (keywords.includes("claim")) {
    return result(
      "DERP_CLAIM",
      agree(["MINING_CONTROLLER"]),
      "Claims accumulated DERP rewards.",
      signals,
    );
  }
  if (keywords.includes("fee") || paid) {
    return result(
      "MINING_FEE",
      "MEDIUM",
      "Payment to a StonkPit contract that does not match a more specific action. Treated as a mining fee.",
      signals,
    );
  }

  return result(
    "UNCLASSIFIED_STONKPIT",
    "LOW",
    `Interacted with a ${purpose} contract but no rule matched the method or the value flow. Review and correct.`,
    signals,
  );
}

// ---------------------------------------------------------------------------

function isStonkPitAdjacent(ctx: ClassifierContext, tx: NormalizedTx): boolean {
  if (tx.logs.some((log) => purposeOf(ctx, log.address) !== null)) return true;
  return tx.transfers.some(
    (t) => ctx.nftContracts.has(t.tokenAddress) || t.tokenAddress === ctx.derpToken,
  );
}

function result(
  category: TxCategory,
  confidence: Confidence,
  explanation: string,
  signals: Signal[],
): ClassificationResult {
  return { category, confidence, explanation, signals: [...signals] };
}
