/**
 * Shadow / delegate discovery.
 *
 * The dashboard reports "Shadow Summoned", which means mining proofs and fees
 * may be submitted by a separate address funded by the main wallet rather than
 * by the main wallet itself. Missing that address would understate both the
 * mining activity and its gas cost.
 *
 * The discovery is deliberately CONSERVATIVE. Receiving funds from the wallet
 * is not, on its own, enough to be pulled into the accounting — that would
 * hoover up every friend, exchange deposit and marketplace payout. An address
 * is only linked when it shows an operational signature:
 *
 *   1. It was created by a contract we registered as a SHADOW_FACTORY, or in a
 *      transaction the main wallet sent that we classified as SHADOW_CREATION.
 *   2. A delegate/operator event names it alongside the main wallet.
 *   3. It calls the SAME StonkPit protocol contracts the main wallet uses AND
 *      its gas is funded by the main wallet.
 *
 * Rule 3 is the "funded by wallet" case, and it requires the protocol
 * interaction as well — funding alone never qualifies.
 */

import type { ContractPurpose } from "@/lib/domain/enums";
import type { NormalizedTx } from "@/lib/ingest/normalize";
import type { EvidenceItem } from "./evidence";
import { confidenceFromEvidence } from "./evidence";

export interface LinkedAccount {
  address: string;
  role: "SHADOW" | "DELEGATE" | "GAS_TANK" | "OPERATOR";
  confidence: "LOW" | "MEDIUM" | "HIGH";
  evidence: EvidenceItem[];
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
}

export interface ShadowDiscoveryInput {
  mainWallet: string;
  /** Transactions sent BY the main wallet. */
  mainWalletTxs: NormalizedTx[];
  /**
   * Transactions sent by candidate addresses (fetched for addresses the main
   * wallet funded). Keyed by lowercase address.
   */
  candidateTxs: Map<string, NormalizedTx[]>;
  contractPurposes: Map<string, ContractPurpose>;
  /** Categories assigned to main-wallet transactions, by hash. */
  categoriesByHash: Map<string, string>;
}

const PROTOCOL_PURPOSES: ReadonlySet<ContractPurpose> = new Set<ContractPurpose>([
  "MINING_PANEL",
  "MINING_CONTROLLER",
  "SHIFT_MANAGER",
  "GAS_TANK",
  "SHADOW_FACTORY",
]);

/**
 * Addresses the main wallet sent native currency to. These are only
 * CANDIDATES — the caller fetches their history and `discoverLinkedAccounts`
 * decides which, if any, are genuinely part of the operation.
 */
export function collectFundedAddresses(
  mainWallet: string,
  transactions: NormalizedTx[],
): Map<string, { totalWei: bigint; firstAt: Date; lastAt: Date; count: number }> {
  const funded = new Map<
    string,
    { totalWei: bigint; firstAt: Date; lastAt: Date; count: number }
  >();
  const main = mainWallet.toLowerCase();

  const record = (to: string, value: bigint, at: Date): void => {
    if (!to || to === main || value <= 0n) return;
    const existing = funded.get(to);
    if (existing) {
      existing.totalWei += value;
      existing.count += 1;
      if (at < existing.firstAt) existing.firstAt = at;
      if (at > existing.lastAt) existing.lastAt = at;
    } else {
      funded.set(to, { totalWei: value, firstAt: at, lastAt: at, count: 1 });
    }
  };

  for (const tx of transactions) {
    if (tx.fromAddress !== main) continue;
    if (tx.toAddress && tx.valueWei > 0n) record(tx.toAddress, tx.valueWei, tx.timestamp);
    for (const internal of tx.internalTransfers) {
      if (internal.from === main) record(internal.to, internal.valueWei, tx.timestamp);
    }
  }

  return funded;
}

/**
 * Decide which candidate addresses are genuinely linked accounts.
 */
export function discoverLinkedAccounts(input: ShadowDiscoveryInput): LinkedAccount[] {
  const main = input.mainWallet.toLowerCase();
  const funded = collectFundedAddresses(main, input.mainWalletTxs);
  const linked: LinkedAccount[] = [];

  // --- 1. Addresses named by a shadow-creation transaction -----------------
  const shadowCreationTargets = new Set<string>();
  for (const tx of input.mainWalletTxs) {
    const category = input.categoriesByHash.get(tx.hash);
    const isShadowCreation = category === "SHADOW_CREATION";
    const viaFactory =
      tx.toAddress !== null &&
      input.contractPurposes.get(tx.toAddress) === "SHADOW_FACTORY";
    if (!isShadowCreation && !viaFactory) continue;

    // Any fresh address named in the decoded params or emitted logs of a
    // shadow-creation call is the shadow itself.
    for (const param of tx.decodedParams) {
      if (typeof param.value === "string" && /^0x[0-9a-fA-F]{40}$/.test(param.value)) {
        const address = param.value.toLowerCase();
        if (address !== main) shadowCreationTargets.add(address);
      }
    }
    for (const log of tx.logs) {
      for (const topic of log.topics.slice(1)) {
        const address = topicToAddress(topic);
        if (address && address !== main) shadowCreationTargets.add(address);
      }
    }
  }

  for (const address of shadowCreationTargets) {
    // Do not treat a known contract as a shadow account.
    if (input.contractPurposes.has(address)) continue;
    const fundedInfo = funded.get(address);
    const evidence: EvidenceItem[] = [
      {
        kind: "DELEGATE_EVENT",
        detail:
          "Named in a transaction that created or configured the shadow/delegate for this wallet.",
      },
    ];
    if (fundedInfo) {
      evidence.push({
        kind: "FUNDED_BY_WALLET",
        detail: `Gas funded by the main wallet across ${fundedInfo.count} transfer(s).`,
      });
    }
    linked.push({
      address,
      role: "SHADOW",
      confidence: confidenceFromEvidence(evidence),
      evidence,
      firstSeenAt: fundedInfo?.firstAt ?? null,
      lastSeenAt: fundedInfo?.lastAt ?? null,
    });
  }

  // --- 2. Funded addresses that operate the SAME protocol contracts --------
  const ourProtocolContracts = new Set(
    input.mainWalletTxs
      .map((tx) => tx.toAddress)
      .filter((a): a is string => a !== null)
      .filter((a) => {
        const purpose = input.contractPurposes.get(a);
        return purpose !== undefined && PROTOCOL_PURPOSES.has(purpose);
      }),
  );

  for (const [address, fundedInfo] of funded) {
    if (linked.some((l) => l.address === address)) continue;
    // A contract that received funds is a gas tank at most, never a shadow.
    const purpose = input.contractPurposes.get(address);
    if (purpose === "GAS_TANK") {
      linked.push({
        address,
        role: "GAS_TANK",
        confidence: "HIGH",
        evidence: [
          {
            kind: "FUNDED_BY_WALLET",
            detail: `Registered gas-tank contract funded by the main wallet ${fundedInfo.count} time(s).`,
          },
        ],
        firstSeenAt: fundedInfo.firstAt,
        lastSeenAt: fundedInfo.lastAt,
      });
      continue;
    }
    if (purpose !== undefined) continue; // some other known contract

    const theirTxs = input.candidateTxs.get(address) ?? [];
    if (theirTxs.length === 0) continue;

    const sharedContracts = theirTxs
      .map((tx) => tx.toAddress)
      .filter((a): a is string => a !== null)
      .filter((a) => ourProtocolContracts.has(a));

    if (sharedContracts.length === 0) {
      // Funded, but does nothing operational. Deliberately NOT linked — this
      // is the guard against hoovering up unrelated recipients.
      continue;
    }

    const uniqueShared = [...new Set(sharedContracts)];
    const evidence: EvidenceItem[] = [
      {
        kind: "DELEGATE_EVENT",
        detail: `Calls ${uniqueShared.length} of the same StonkPit protocol contract(s) the main wallet uses, across ${sharedContracts.length} transaction(s).`,
      },
      {
        kind: "FUNDED_BY_WALLET",
        detail: `Gas funded by the main wallet across ${fundedInfo.count} transfer(s).`,
      },
    ];

    linked.push({
      address,
      role: "DELEGATE",
      confidence: confidenceFromEvidence(evidence),
      evidence,
      firstSeenAt: fundedInfo.firstAt,
      lastSeenAt: fundedInfo.lastAt,
    });
  }

  return linked;
}

/** Decode an indexed address topic (32 bytes, left-padded) to an address. */
export function topicToAddress(topic: string | null | undefined): string | null {
  if (!topic) return null;
  const clean = topic.replace(/^0x/, "");
  if (clean.length !== 64) return null;
  const padding = clean.slice(0, 24);
  if (padding !== "0".repeat(24)) return null;
  const address = `0x${clean.slice(24)}`.toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(address) ? address : null;
}
