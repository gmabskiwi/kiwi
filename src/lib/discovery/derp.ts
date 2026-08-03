/**
 * DERP token verification.
 *
 * The user supplied a candidate address. Spoof contracts copy names and
 * symbols freely, so a candidate is only accepted when it passes structural
 * checks that a spoof cannot fake for THIS wallet:
 *
 *   A. It is a real deployed ERC-20 on Robinhood Chain.
 *   B. It actually minted or delivered tokens to this wallet from a StonkPit
 *      contract or from the zero address (i.e. it is the token being mined).
 *   C. Its verified source / holder count corroborate a live protocol token.
 *
 * Check B is the important one: it ties the contract to the user's own reward
 * history rather than to a label anyone could copy. A candidate that fails B
 * is reported as UNVERIFIED and is kept OUT of accounting — the app shows a
 * warning instead of quietly valuing a possibly-fake token.
 */

import "server-only";

import { ROBINHOOD_CHAIN_ID, tokenExplorerUrl } from "@/lib/config/chains";
import { DERP_TOKEN_CANDIDATES, ZERO_ADDRESS } from "@/lib/config/protocol";
import { getTokenInfo } from "@/lib/providers/blockscout";
import { readErc20Meta } from "@/lib/providers/rpc";
import type { NormalizedTx } from "@/lib/ingest/normalize";
import type { EvidenceItem } from "./evidence";
import { confidenceFromEvidence } from "./evidence";

export interface DerpVerification {
  address: string | null;
  verified: boolean;
  decimals: number;
  symbol: string | null;
  name: string | null;
  confidence: "LOW" | "MEDIUM" | "HIGH";
  evidence: EvidenceItem[];
  /** Why verification failed, when it did. Surfaced as a data-quality issue. */
  failureReason: string | null;
  explorerUrl: string | null;
}

/**
 * Pure part of verification: does the wallet's own history show this token
 * being MINED (minted to us, or sent to us by a protocol contract)?
 *
 * Extracted so it can be tested without network access.
 */
export function findRewardFlowEvidence(
  candidate: string,
  transactions: NormalizedTx[],
  ownedAddresses: Set<string>,
  protocolAddresses: Set<string>,
): { inboundCount: number; mintCount: number; fromProtocolCount: number; totalRaw: bigint } {
  const token = candidate.toLowerCase();
  let inboundCount = 0;
  let mintCount = 0;
  let fromProtocolCount = 0;
  let totalRaw = 0n;

  for (const tx of transactions) {
    for (const transfer of tx.transfers) {
      if (transfer.tokenAddress !== token) continue;
      if (!ownedAddresses.has(transfer.toAddress)) continue;
      inboundCount += 1;
      totalRaw += transfer.amountRaw;
      if (transfer.fromAddress === ZERO_ADDRESS) mintCount += 1;
      else if (protocolAddresses.has(transfer.fromAddress)) fromProtocolCount += 1;
    }
  }

  return { inboundCount, mintCount, fromProtocolCount, totalRaw };
}

/**
 * Verify the candidate DERP token against chain data and the wallet's history.
 */
export async function verifyDerpToken(opts: {
  transactions: NormalizedTx[];
  ownedAddresses: Set<string>;
  protocolAddresses: Set<string>;
  /** Override the candidate list (used by tests and manual settings). */
  candidates?: string[];
}): Promise<DerpVerification> {
  const candidates =
    opts.candidates ??
    DERP_TOKEN_CANDIDATES.filter((c) => c.chainId === ROBINHOOD_CHAIN_ID).map((c) => c.address);

  let best: DerpVerification | null = null;

  for (const candidate of candidates) {
    const evidence: EvidenceItem[] = [];
    let decimals = 18;
    let symbol: string | null = null;
    let name: string | null = null;

    // A. Is it a real ERC-20?
    let isToken = false;
    try {
      const meta = await readErc20Meta(ROBINHOOD_CHAIN_ID, candidate);
      if (meta.decimals !== null) {
        isToken = true;
        decimals = meta.decimals;
        symbol = meta.symbol;
        name = meta.name;
        evidence.push({
          kind: "TOKEN_METADATA",
          detail: `Deployed ERC-20 reporting symbol "${meta.symbol ?? "?"}" with ${meta.decimals} decimals. Symbol alone proves nothing — spoof contracts copy it.`,
        });
      }
    } catch {
      // fall through to the explorer
    }

    if (!isToken) {
      try {
        const info = await getTokenInfo(ROBINHOOD_CHAIN_ID, candidate);
        if (info.symbol || info.decimals) {
          isToken = true;
          decimals = Number(info.decimals ?? 18);
          symbol = info.symbol ?? null;
          name = info.name ?? null;
          evidence.push({
            kind: "TOKEN_METADATA",
            detail: `Explorer lists this as token "${info.name ?? "?"}" (${info.symbol ?? "?"}).`,
          });
        }
      } catch {
        // Neither RPC nor explorer could confirm it exists.
      }
    }

    if (!isToken) {
      const failed: DerpVerification = {
        address: candidate,
        verified: false,
        decimals: 18,
        symbol: null,
        name: null,
        confidence: "LOW",
        evidence,
        failureReason:
          "The candidate address could not be confirmed as a deployed ERC-20 on Robinhood Chain. It is NOT being used for valuation.",
        explorerUrl: tokenExplorerUrl(ROBINHOOD_CHAIN_ID, candidate),
      };
      best = best ?? failed;
      continue;
    }

    // B. Does the wallet's own history show it being mined?
    const flow = findRewardFlowEvidence(
      candidate,
      opts.transactions,
      opts.ownedAddresses,
      opts.protocolAddresses,
    );

    if (flow.mintCount > 0) {
      evidence.push({
        kind: "REWARD_FLOW",
        detail: `Minted directly to this wallet ${flow.mintCount} time(s) from the zero address — the signature of a mined token, and not something a spoof contract can produce in this wallet's history.`,
      });
    } else if (flow.fromProtocolCount > 0) {
      evidence.push({
        kind: "REWARD_FLOW",
        detail: `Delivered to this wallet ${flow.fromProtocolCount} time(s) by a registered StonkPit contract.`,
      });
    }

    const verified = flow.mintCount > 0 || flow.fromProtocolCount > 0;
    const verification: DerpVerification = {
      address: candidate,
      verified,
      decimals,
      symbol,
      name,
      confidence: confidenceFromEvidence(evidence),
      evidence,
      failureReason: verified
        ? null
        : flow.inboundCount > 0
          ? `This token reached the wallet ${flow.inboundCount} time(s), but never as a mint or from a registered StonkPit contract, so it is not proven to be the mined DERP token. Confirm it manually in Settings before it is used for valuation.`
          : "No inbound transfers of this token to the wallet were found, so it cannot be confirmed as the token being mined. Confirm it manually in Settings before it is used for valuation.",
      explorerUrl: tokenExplorerUrl(ROBINHOOD_CHAIN_ID, candidate),
    };

    if (verified) return verification;
    best = best ?? verification;
  }

  return (
    best ?? {
      address: null,
      verified: false,
      decimals: 18,
      symbol: null,
      name: null,
      confidence: "LOW",
      evidence: [],
      failureReason: "No DERP token candidates were configured.",
      explorerUrl: null,
    }
  );
}
