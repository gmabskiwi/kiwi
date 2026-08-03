/**
 * Evidence records. A contract is only ever classified from accumulated,
 * inspectable evidence — never from its name.
 */

import type { Confidence, ContractPurpose } from "@/lib/domain/enums";

export interface EvidenceItem {
  /** Machine-readable evidence type; drives scoring. */
  kind: EvidenceKind;
  /** Plain-English justification shown in the Contract Registry. */
  detail: string;
  txHash?: string;
  url?: string;
  /** Purpose this evidence supports. */
  supports?: ContractPurpose;
}

export const EVIDENCE_KINDS = [
  "ERC165_INTERFACE", // contract advertises ERC-721/1155 — structural proof
  "VERIFIED_ABI", // explorer served verified source with these functions
  "ABI_FUNCTION_MATCH", // verified ABI contains a decisive function
  "TOKEN_METADATA", // name/symbol/decimals read from chain (weak alone)
  "REWARD_FLOW", // this contract actually minted/sent the token we earn
  "NFT_TRANSFER_FLOW", // our tracked NFTs actually moved through it
  "INTERACTION_COUNT", // how often the wallet calls it
  "BRIDGE_PAIRING", // same token id observed on both chains
  "OFFICIAL_SITE_LINK", // address published by the official StonkPit surface
  "DELEGATE_EVENT", // an event assigned an operator/delegate
  "FUNDED_BY_WALLET", // the main wallet funded its gas
  "USER_CONFIRMED", // the user pinned this classification
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/**
 * How much each evidence kind is worth. Metadata alone can never reach the
 * threshold for a confident classification — that is the point.
 */
const EVIDENCE_WEIGHT: Record<EvidenceKind, number> = {
  USER_CONFIRMED: 100,
  ERC165_INTERFACE: 40,
  REWARD_FLOW: 40,
  VERIFIED_ABI: 25,
  ABI_FUNCTION_MATCH: 30,
  NFT_TRANSFER_FLOW: 30,
  BRIDGE_PAIRING: 30,
  OFFICIAL_SITE_LINK: 35,
  DELEGATE_EVENT: 35,
  FUNDED_BY_WALLET: 15,
  INTERACTION_COUNT: 10,
  TOKEN_METADATA: 5, // deliberately near-worthless: spoofable
};

export function scoreEvidence(items: EvidenceItem[]): number {
  // Each kind counts once, so 400 calls do not out-vote one structural proof.
  const seen = new Set<EvidenceKind>();
  let score = 0;
  for (const item of items) {
    if (seen.has(item.kind)) continue;
    seen.add(item.kind);
    score += EVIDENCE_WEIGHT[item.kind] ?? 0;
  }
  return score;
}

export function confidenceFromEvidence(items: EvidenceItem[]): Confidence {
  const score = scoreEvidence(items);
  if (score >= 60) return "HIGH";
  if (score >= 30) return "MEDIUM";
  return "LOW";
}

/**
 * Guard for the "never classify from a name alone" rule: returns true when the
 * only evidence we hold is metadata.
 */
export function isNameOnlyEvidence(items: EvidenceItem[]): boolean {
  return items.length > 0 && items.every((i) => i.kind === "TOKEN_METADATA");
}
