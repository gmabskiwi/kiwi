/**
 * StonkPit / DERP protocol constants and discovery hints.
 *
 * Nothing here is treated as ground truth. Candidate addresses are STARTING
 * POINTS for verification: `verifyDerpToken()` in src/lib/discovery/derp.ts
 * must confirm a candidate against on-chain bytecode/metadata and observed
 * reward flows before the app will use it. Token names and symbols are never
 * sufficient on their own — spoof contracts trivially copy both.
 */

import { toEventSelector, toFunctionSelector } from "viem";
import { APECHAIN_CHAIN_ID, ROBINHOOD_CHAIN_ID } from "./chains";

/** The wallet under analysis. Public address only — read-only app. */
export const DEFAULT_WALLET =
  "0xF3f2906E6c18fEe22c4AA217889dB4DCEb0496Af".toLowerCase();

/** The panel anchor called out by the dashboard. */
export const ANCHOR_TOKEN_ID = "2732";

/**
 * Candidate DERP token, supplied by the user and pending verification.
 * `status: "CANDIDATE"` keeps it out of accounting until verified.
 */
export const DERP_TOKEN_CANDIDATES = [
  {
    address: "0x6543B7746ca744C4bb2198191E71f40FF04C41b9".toLowerCase(),
    chainId: ROBINHOOD_CHAIN_ID,
    status: "CANDIDATE" as const,
    note: "Supplied by user; must be confirmed against StonkPit and the explorer before use.",
  },
];

/** Official StonkPit surfaces used to corroborate discovered addresses. */
export const STONKPIT_SITES = [
  "https://stonkpit.xyz",
  "https://www.stonkbrokers.cash",
];

/**
 * Zero address — mints come from it, burns go to it. Used structurally by the
 * classifier (not by name) to tell a mint from a purchase.
 */
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/**
 * Standard event topic0 values, derived (not hardcoded) so a typo cannot
 * silently break classification.
 */
export const EVENT_TOPICS = {
  transfer: toEventSelector("Transfer(address,address,uint256)"),
  transferSingle: toEventSelector(
    "TransferSingle(address,address,address,uint256,uint256)",
  ),
  transferBatch: toEventSelector(
    "TransferBatch(address,address,address,uint256[],uint256[])",
  ),
  approvalForAll: toEventSelector("ApprovalForAll(address,address,bool)"),
} as const;

/**
 * Well-known function selectors we can decode without an ABI.
 */
export const KNOWN_SELECTORS: Record<string, string> = Object.fromEntries(
  [
    "transfer(address,uint256)",
    "transferFrom(address,address,uint256)",
    "safeTransferFrom(address,address,uint256)",
    "approve(address,uint256)",
    "setApprovalForAll(address,bool)",
    "mint(address,uint256)",
    "deposit()",
    "withdraw(uint256)",
  ].map((sig) => [toFunctionSelector(sig), sig]),
);

/**
 * Keyword families used to *corroborate* a classification.
 *
 * These never decide a category alone. The classifier requires a structural
 * signal (a token movement, a value flow, a known contract purpose) and uses
 * these only to disambiguate between structurally similar candidates, and it
 * records the keyword hit as named evidence so the user can audit the call.
 */
export const METHOD_KEYWORDS = {
  activation: ["activate", "hire", "hireseat", "seat", "enable", "buyseat"],
  deactivation: ["deactivate", "unhire", "release", "disable", "firese"],
  panel: ["panel", "createpanel", "openpanel", "rig"],
  anchor: ["anchor", "setanchor", "bind", "keyto"],
  shiftStart: ["clockin", "startshift", "beginshift", "punchin", "start"],
  shiftEnd: ["clockout", "endshift", "completeshift", "punchout", "finish"],
  proof: ["submitproof", "proof", "tick", "work", "solve", "nonce", "hash"],
  print: ["print", "mine", "reward", "emit", "payout"],
  claim: ["claim", "harvest", "collect", "withdrawrewards"],
  bridge: ["bridge", "send", "lzsend", "sendfrom", "teleport", "crosschain"],
  gasTank: ["gastank", "fund", "topup", "refuel", "depositgas"],
  shadow: ["shadow", "summon", "delegate", "session", "operator", "deploysh"],
  fee: ["setfee", "payfee", "miningfee", "fee"],
  swap: ["swap", "exactinput", "exactoutput", "swapexact", "multicall"],
  marketplace: ["fulfill", "fulfillorder", "matchorders", "buy", "acceptoffer", "takeorder"],
} as const;

export type MethodKeywordFamily = keyof typeof METHOD_KEYWORDS;

export function matchMethodKeyword(
  methodName: string | null | undefined,
): MethodKeywordFamily[] {
  if (!methodName) return [];
  const lower = methodName.toLowerCase();
  const hits: MethodKeywordFamily[] = [];
  for (const [family, words] of Object.entries(METHOD_KEYWORDS)) {
    if (words.some((w) => lower.includes(w))) hits.push(family as MethodKeywordFamily);
  }
  return hits;
}

/**
 * NFT collection families. PitBoys are MineBoys bridged over LayerZero with
 * the SAME token id, so both contracts map to one asset family and a bridge is
 * never a sale or a new acquisition.
 */
export const NFT_FAMILIES = {
  MINEBOY_PITBOY: {
    label: "MineBoys / PitBoys",
    chains: [APECHAIN_CHAIN_ID, ROBINHOOD_CHAIN_ID],
    /** Sides of the bridge — populated by discovery, not hardcoded. */
    roles: {
      [APECHAIN_CHAIN_ID]: "MINEBOYS_NFT" as const,
      [ROBINHOOD_CHAIN_ID]: "PITBOYS_NFT" as const,
    },
  },
} as const;

/** Creator royalty applied to PitBoys secondary sales, per the brief. */
export const CREATOR_ROYALTY_RATE = 0.05;

/** Typical marketplace take rate; overridable in Settings. */
export const DEFAULT_MARKETPLACE_FEE_RATE = 0.025;

/** DERP is assumed 18-decimal until the verified token reports otherwise. */
export const DEFAULT_DERP_DECIMALS = 18;

/** Snapshot supplied by the user, seeded on first run. */
export const SEED_SNAPSHOT = {
  takenAt: new Date("2026-08-03T22:29:00+01:00"),
  ownedMiners: 9,
  activatedMiners: 9,
  miningMiners: 9,
  panelCapacity: 16,
  anchorTokenId: ANCHOR_TOKEN_ID,
  totalTicks: 80_381_959n,
  hashRate: 176_662,
  nextPrintDisplay: 408,
  totalShifts: 136,
  pitBoyMineRemaining: "712750546",
  pitBoyMinePercent: 16.03,
  stonkBrokerMineRemaining: "3258866249",
  stonkBrokerMinePercent: 73.33,
  shadowSummoned: true,
  seatsHired: true,
  miningFeesSet: true,
  gasTankReady: true,
  autoMode: true,
  notes:
    "Initial manual baseline from the StonkPit dashboard. Anchor is ShadowBoy #2732; " +
    "the dashboard warns that transferring the anchor deactivates every paid activation, " +
    "and they only reactivate if the anchor returns.",
};

/**
 * The anchor warning, shown verbatim beside #2732 everywhere it appears.
 */
export const ANCHOR_WARNING =
  "Transferring this anchor may deactivate all paid seats.";
