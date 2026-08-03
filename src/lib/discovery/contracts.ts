/**
 * Contract discovery.
 *
 * Builds the Contract Registry by following what the wallet actually did:
 * every counterparty, every token contract that moved, every log emitter. Each
 * candidate is then probed (ERC-165, verified ABI, token metadata, reward
 * flow) and classified from the accumulated evidence.
 *
 * The invariant: `classifyContract` refuses to return anything but UNKNOWN
 * when the only evidence is a name or symbol.
 */

import "server-only";

import type { SupportedChainId } from "@/lib/config/chains";
import { addressExplorerUrl, APECHAIN_CHAIN_ID, ROBINHOOD_CHAIN_ID } from "@/lib/config/chains";
import type { ContractPurpose } from "@/lib/domain/enums";
import { getSmartContract, getTokenInfo } from "@/lib/providers/blockscout";
import { INTERFACE_IDS, hasBytecode, readErc20Meta, supportsInterface } from "@/lib/providers/rpc";
import {
  confidenceFromEvidence,
  isNameOnlyEvidence,
  type EvidenceItem,
} from "./evidence";
import type { NormalizedTx } from "@/lib/ingest/normalize";

export interface ContractCandidate {
  chainId: SupportedChainId;
  address: string;
  interactionCount: number;
  /** Methods the wallet called on it — corroboration only. */
  methodNames: Set<string>;
  /** True when our tracked NFTs moved through it. */
  movedTrackedNfts: boolean;
  /** True when it emitted logs in our transactions. */
  emittedLogs: boolean;
}

/** Collect every address the wallet touched, with interaction counts. */
export function collectCandidates(
  chainId: SupportedChainId,
  transactions: NormalizedTx[],
): Map<string, ContractCandidate> {
  const candidates = new Map<string, ContractCandidate>();

  const ensure = (address: string): ContractCandidate => {
    const key = address.toLowerCase();
    const existing = candidates.get(key);
    if (existing) return existing;
    const created: ContractCandidate = {
      chainId,
      address: key,
      interactionCount: 0,
      methodNames: new Set(),
      movedTrackedNfts: false,
      emittedLogs: false,
    };
    candidates.set(key, created);
    return created;
  };

  for (const tx of transactions) {
    if (tx.toAddress) {
      const candidate = ensure(tx.toAddress);
      candidate.interactionCount += 1;
      if (tx.methodName) candidate.methodNames.add(tx.methodName);
    }
    for (const transfer of tx.transfers) {
      if (!transfer.tokenAddress) continue;
      const candidate = ensure(transfer.tokenAddress);
      candidate.interactionCount += 1;
      if (transfer.standard === "ERC721" || transfer.standard === "ERC1155") {
        candidate.movedTrackedNfts = true;
      }
    }
    for (const log of tx.logs) {
      if (!log.address) continue;
      ensure(log.address).emittedLogs = true;
    }
  }

  return candidates;
}

export interface ProbeResult {
  chainId: SupportedChainId;
  address: string;
  isContract: boolean;
  verified: boolean;
  abiJson: string | null;
  abiFunctionNames: string[];
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  isErc721: boolean;
  isErc1155: boolean;
  isErc20: boolean;
  evidence: EvidenceItem[];
}

/**
 * Probe one candidate: bytecode, ERC-165 interfaces, verified ABI, token
 * metadata. Failures are tolerated — a missing explorer just means less
 * evidence, and less evidence means a lower confidence, not a guess.
 */
export async function probeContract(
  chainId: SupportedChainId,
  address: string,
): Promise<ProbeResult> {
  const evidence: EvidenceItem[] = [];
  const result: ProbeResult = {
    chainId,
    address: address.toLowerCase(),
    isContract: false,
    verified: false,
    abiJson: null,
    abiFunctionNames: [],
    name: null,
    symbol: null,
    decimals: null,
    isErc721: false,
    isErc1155: false,
    isErc20: false,
    evidence,
  };

  result.isContract = await hasBytecode(chainId, address);
  if (!result.isContract) return result;

  const [erc721, erc1155] = await Promise.all([
    supportsInterface(chainId, address, INTERFACE_IDS.erc721),
    supportsInterface(chainId, address, INTERFACE_IDS.erc1155),
  ]);
  result.isErc721 = erc721;
  result.isErc1155 = erc1155;
  if (erc721 || erc1155) {
    evidence.push({
      kind: "ERC165_INTERFACE",
      detail: `Contract reports ERC-165 support for ${erc721 ? "ERC-721" : "ERC-1155"}. This is structural proof of the standard, independent of its name.`,
    });
  }

  // Verified source/ABI from the explorer.
  try {
    const contract = await getSmartContract(chainId, address);
    if (contract.is_verified === true) {
      result.verified = true;
      if (contract.abi) {
        result.abiJson = JSON.stringify(contract.abi);
        result.abiFunctionNames = extractFunctionNames(contract.abi);
      }
      evidence.push({
        kind: "VERIFIED_ABI",
        detail: `Source is verified on the explorer${contract.name ? ` as "${contract.name}"` : ""}${
          result.abiFunctionNames.length
            ? `, exposing ${result.abiFunctionNames.length} functions`
            : ""
        }.`,
        url: addressExplorerUrl(chainId, address),
      });
      if (contract.name) result.name = contract.name;
    }
  } catch {
    // Not verified, or the explorer is unavailable. Both are fine.
  }

  // Token metadata. Recorded but deliberately near-worthless for scoring.
  try {
    const info = await getTokenInfo(chainId, address);
    result.name = result.name ?? info.name ?? null;
    result.symbol = info.symbol ?? null;
    result.decimals =
      info.decimals === null || info.decimals === undefined ? null : Number(info.decimals);
    result.isErc20 = (info.type ?? "").toUpperCase().replace(/[-_]/g, "").includes("ERC20");
    if (info.symbol || info.name) {
      evidence.push({
        kind: "TOKEN_METADATA",
        detail: `Reports name "${info.name ?? "?"}" / symbol "${info.symbol ?? "?"}". Names and symbols are freely spoofable and carry almost no weight on their own.`,
      });
    }
  } catch {
    if (!result.isErc721 && !result.isErc1155) {
      try {
        const meta = await readErc20Meta(chainId, address);
        result.name = result.name ?? meta.name;
        result.symbol = meta.symbol;
        result.decimals = meta.decimals;
        result.isErc20 = meta.decimals !== null;
        if (meta.symbol || meta.name) {
          evidence.push({
            kind: "TOKEN_METADATA",
            detail: `On-chain name "${meta.name ?? "?"}" / symbol "${meta.symbol ?? "?"}" (spoofable; low weight).`,
          });
        }
      } catch {
        // Not a token. Nothing more to learn here.
      }
    }
  }

  return result;
}

function extractFunctionNames(abi: unknown[]): string[] {
  const names: string[] = [];
  for (const entry of abi) {
    if (
      typeof entry === "object" &&
      entry !== null &&
      "type" in entry &&
      (entry as { type?: unknown }).type === "function" &&
      "name" in entry &&
      typeof (entry as { name?: unknown }).name === "string"
    ) {
      names.push((entry as { name: string }).name);
    }
  }
  return names;
}

/**
 * ABI function-name families that give DECISIVE structural evidence of a
 * StonkPit role. Unlike the classifier's method keywords these are matched
 * against a VERIFIED ABI, so the contract genuinely implements them.
 */
const ABI_ROLE_SIGNATURES: { purpose: ContractPurpose; needles: string[] }[] = [
  { purpose: "MINING_PANEL", needles: ["panel", "anchor", "seat", "hire"] },
  { purpose: "SHIFT_MANAGER", needles: ["shift", "clockin", "clockout", "punch"] },
  { purpose: "MINING_CONTROLLER", needles: ["submitproof", "mine", "print", "tick", "claim"] },
  { purpose: "GAS_TANK", needles: ["gastank", "refuel", "topup", "fundgas"] },
  { purpose: "SHADOW_FACTORY", needles: ["shadow", "summon", "delegate", "session"] },
  { purpose: "BRIDGE", needles: ["lzreceive", "sendfrom", "bridge", "crosschain", "endpoint"] },
  { purpose: "DEX_ROUTER", needles: ["swapexact", "exactinput", "addliquidity"] },
  { purpose: "DEX_POOL", needles: ["getreserves", "swap", "token0", "token1"] },
  { purpose: "MARKETPLACE", needles: ["fulfillorder", "matchorders", "cancelorder", "acceptoffer"] },
];

export interface ClassifyContractInput {
  probe: ProbeResult;
  candidate: ContractCandidate | undefined;
  /** Verified DERP token address, if known. */
  derpToken: string | null;
  /** Did this contract mint or send DERP to us? Decisive reward-flow evidence. */
  emittedRewardsToUs: boolean;
  /** Did our tracked NFT token ids move through it? */
  movedTrackedNfts: boolean;
  /** Same token id seen on both chains via this contract. */
  bridgePaired: boolean;
  /** Address published on an official StonkPit surface. */
  officialSiteListed: boolean;
  userConfirmedPurpose?: ContractPurpose;
}

export interface ContractClassification {
  purpose: ContractPurpose;
  confidence: ReturnType<typeof confidenceFromEvidence>;
  evidence: EvidenceItem[];
  verification: "VERIFIED" | "UNVERIFIED" | "PARTIAL";
  abiSource: "BLOCKSCOUT" | "LOCAL_ABI" | "HEURISTIC" | "NONE";
}

/**
 * Decide what a contract is.
 *
 * Hard rule: if the accumulated evidence is nothing but token metadata, the
 * purpose stays UNKNOWN regardless of how suggestive the name is.
 */
export function classifyContract(input: ClassifyContractInput): ContractClassification {
  const evidence: EvidenceItem[] = [...input.probe.evidence];
  const { probe } = input;

  if (input.candidate && input.candidate.interactionCount > 0) {
    evidence.push({
      kind: "INTERACTION_COUNT",
      detail: `The wallet interacted with this contract ${input.candidate.interactionCount} time(s).`,
    });
  }
  if (input.officialSiteListed) {
    evidence.push({
      kind: "OFFICIAL_SITE_LINK",
      detail: "This address is published on an official StonkPit surface.",
    });
  }
  if (input.emittedRewardsToUs) {
    evidence.push({
      kind: "REWARD_FLOW",
      detail: "This contract actually minted or sent the verified reward token to the wallet.",
    });
  }
  if (input.movedTrackedNfts) {
    evidence.push({
      kind: "NFT_TRANSFER_FLOW",
      detail: "Tracked MineBoy/PitBoy token ids moved through this contract.",
    });
  }
  if (input.bridgePaired) {
    evidence.push({
      kind: "BRIDGE_PAIRING",
      detail: "The same token id was observed on both ApeChain and Robinhood Chain via this contract.",
    });
  }

  let purpose: ContractPurpose = "UNKNOWN";

  if (input.userConfirmedPurpose) {
    evidence.push({
      kind: "USER_CONFIRMED",
      detail: `The user pinned this contract as ${input.userConfirmedPurpose}.`,
    });
    purpose = input.userConfirmedPurpose;
  } else if (input.derpToken && probe.address === input.derpToken) {
    purpose = "DERP_TOKEN";
  } else if (probe.isErc721 || probe.isErc1155) {
    // Structural: it is definitely an NFT contract. Which family it is comes
    // from where it lives plus whether our token ids moved through it.
    if (input.movedTrackedNfts || input.bridgePaired) {
      purpose =
        probe.chainId === APECHAIN_CHAIN_ID
          ? "MINEBOYS_NFT"
          : probe.chainId === ROBINHOOD_CHAIN_ID
            ? "PITBOYS_NFT"
            : "UNKNOWN";
    } else {
      purpose = "UNKNOWN";
      evidence.push({
        kind: "ERC165_INTERFACE",
        detail:
          "Confirmed NFT contract, but none of the tracked token ids moved through it, so its role in this operation is unproven.",
      });
    }
  } else if (input.emittedRewardsToUs) {
    purpose = "MINING_CONTROLLER";
  }

  // Verified-ABI function matching. Only applied when we actually hold a
  // verified ABI, so this is structural rather than name-based.
  if (purpose === "UNKNOWN" && probe.verified && probe.abiFunctionNames.length > 0) {
    const lowered = probe.abiFunctionNames.map((n) => n.toLowerCase());
    for (const rule of ABI_ROLE_SIGNATURES) {
      const hits = rule.needles.filter((needle) => lowered.some((fn) => fn.includes(needle)));
      // Require two independent function hits so a single generic name like
      // "swap" or "mine" cannot carry a classification on its own.
      if (hits.length >= 2) {
        purpose = rule.purpose;
        evidence.push({
          kind: "ABI_FUNCTION_MATCH",
          detail: `Verified ABI implements ${hits.join(", ")}, which together identify a ${rule.purpose}.`,
          supports: rule.purpose,
        });
        break;
      }
    }
  }

  if (purpose === "UNKNOWN" && probe.isErc20 && input.derpToken !== probe.address) {
    purpose = "OTHER_TOKEN";
  }

  // The name-only guard.
  if (purpose !== "UNKNOWN" && isNameOnlyEvidence(evidence)) {
    purpose = "UNKNOWN";
    evidence.push({
      kind: "TOKEN_METADATA",
      detail:
        "Refused to classify: the only available evidence was the contract's name/symbol, which proves nothing.",
    });
  }

  return {
    purpose,
    confidence: confidenceFromEvidence(evidence),
    evidence,
    verification: probe.verified ? "VERIFIED" : probe.isContract ? "UNVERIFIED" : "UNVERIFIED",
    abiSource: probe.abiJson ? "BLOCKSCOUT" : probe.isContract ? "HEURISTIC" : "NONE",
  };
}
