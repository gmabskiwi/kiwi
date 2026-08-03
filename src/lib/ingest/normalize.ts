/**
 * Turn raw explorer payloads into the app's normalized shapes.
 *
 * Kept free of I/O and of `server-only` so the classifier tests can build
 * realistic inputs without a network or a database.
 */

import type {
  BsInternalTx,
  BsLog,
  BsTokenTransfer,
  BsTransaction,
} from "@/lib/schemas/blockscout";

export interface NormalizedTransfer {
  standard: "ERC20" | "ERC721" | "ERC1155" | "NATIVE";
  tokenAddress: string;
  tokenSymbol: string | null;
  tokenDecimals: number | null;
  tokenId: string | null;
  fromAddress: string;
  toAddress: string;
  amountRaw: bigint;
  logIndex: number;
}

export interface NormalizedTx {
  chainId: number;
  hash: string;
  blockNumber: bigint;
  timestamp: Date;
  fromAddress: string;
  toAddress: string | null;
  methodId: string | null;
  methodName: string | null;
  valueWei: bigint;
  gasUsed: bigint;
  gasPriceWei: bigint;
  gasCostWei: bigint;
  gasTokenSymbol: "ETH" | "APE";
  success: boolean;
  transfers: NormalizedTransfer[];
  /** Native-value movements inside the tx (marketplace payouts, royalties). */
  internalTransfers: { from: string; to: string; valueWei: bigint }[];
  logs: NormalizedLog[];
  decodedParams: { name: string | null; type: string | null; value: unknown }[];
}

export interface NormalizedLog {
  address: string;
  topic0: string | null;
  topics: string[];
  data: string;
  decodedName: string | null;
  logIndex: number;
}

function lower(value: string | null | undefined): string {
  return (value ?? "").toLowerCase();
}

function big(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined) return 0n;
  const str = String(value).trim();
  if (str === "") return 0n;
  try {
    return BigInt(str.includes(".") ? str.split(".")[0] ?? "0" : str);
  } catch {
    return 0n;
  }
}

function parseDate(value: string | null | undefined): Date {
  if (!value) return new Date(0);
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

/** Blockscout puts the standard in token.type, e.g. "ERC-20"/"ERC-721". */
function standardOf(type: string | null | undefined): NormalizedTransfer["standard"] {
  const normalized = (type ?? "").toUpperCase().replace(/[-_]/g, "");
  if (normalized.includes("ERC721")) return "ERC721";
  if (normalized.includes("ERC1155")) return "ERC1155";
  if (normalized.includes("ERC20")) return "ERC20";
  return "ERC20";
}

export function normalizeTokenTransfer(raw: BsTokenTransfer): NormalizedTransfer {
  const tokenId = raw.total?.token_id ?? null;
  const standard = tokenId !== null && tokenId !== undefined
    ? standardOf(raw.token?.type) === "ERC1155"
      ? "ERC1155"
      : "ERC721"
    : standardOf(raw.token?.type);

  const decimalsRaw = raw.token?.decimals;
  const decimals =
    decimalsRaw === null || decimalsRaw === undefined ? null : Number(decimalsRaw);

  return {
    standard,
    tokenAddress: lower(raw.token?.address ?? raw.token?.address_hash),
    tokenSymbol: raw.token?.symbol ?? null,
    tokenDecimals: Number.isFinite(decimals) ? decimals : null,
    tokenId: tokenId ?? null,
    fromAddress: lower(raw.from?.hash),
    toAddress: lower(raw.to?.hash),
    // ERC-721 transfers report the token id, not an amount; count them as 1.
    amountRaw:
      standard === "ERC721" ? 1n : big(raw.total?.value ?? null),
    logIndex: Number(raw.log_index ?? 0) || 0,
  };
}

export function normalizeLog(raw: BsLog): NormalizedLog {
  const topics = (raw.topics ?? []).filter((t): t is string => typeof t === "string");
  return {
    address: lower(raw.address?.hash),
    topic0: topics[0] ?? null,
    topics,
    data: raw.data ?? "0x",
    decodedName: raw.decoded?.method_call ?? null,
    logIndex: Number(raw.index ?? 0) || 0,
  };
}

export function txHashOf(
  raw: { transaction_hash?: string | null; tx_hash?: string | null },
): string {
  return lower(raw.transaction_hash ?? raw.tx_hash ?? "");
}

export interface NormalizeInput {
  chainId: number;
  nativeSymbol: "ETH" | "APE";
  transaction: BsTransaction;
  transfers: BsTokenTransfer[];
  internal: BsInternalTx[];
  logs: BsLog[];
}

export function normalizeTransaction(input: NormalizeInput): NormalizedTx {
  const { transaction: tx } = input;
  const gasUsed = big(tx.gas_used);
  const gasPrice = big(tx.gas_price);
  // Prefer the explorer's own fee figure: on L2s the effective gas price can
  // differ from the posted gas price, and fee.value already accounts for it.
  const feeValue = big(tx.fee?.value ?? null);
  const gasCost = feeValue > 0n ? feeValue : gasUsed * gasPrice;

  const status = (tx.status ?? tx.result ?? "ok").toLowerCase();
  const success = status === "ok" || status === "success" || status === "1";

  return {
    chainId: input.chainId,
    hash: lower(tx.hash),
    blockNumber: BigInt(tx.block_number ?? 0),
    timestamp: parseDate(tx.timestamp),
    fromAddress: lower(tx.from?.hash),
    toAddress: tx.to?.hash ? lower(tx.to.hash) : null,
    methodId: tx.decoded_input?.method_id
      ? `0x${tx.decoded_input.method_id.replace(/^0x/, "")}`
      : null,
    // `method` is Blockscout's decoded name when it knows the ABI, otherwise
    // the raw selector. Either way it is only ever a corroborating signal.
    methodName: tx.decoded_input?.method_call?.split("(")[0] ?? tx.method ?? null,
    valueWei: big(tx.value),
    gasUsed,
    gasPriceWei: gasPrice,
    gasCostWei: gasCost,
    gasTokenSymbol: input.nativeSymbol,
    success,
    transfers: input.transfers.map(normalizeTokenTransfer),
    internalTransfers: input.internal
      .filter((i) => big(i.value) > 0n)
      .map((i) => ({
        from: lower(i.from?.hash),
        to: lower(i.to?.hash),
        valueWei: big(i.value),
      })),
    logs: input.logs.map(normalizeLog),
    decodedParams: (tx.decoded_input?.parameters ?? []).map((p) => ({
      name: p.name ?? null,
      type: p.type ?? null,
      value: p.value ?? null,
    })),
  };
}

/** Index a flat list of transfers/logs/internals by transaction hash. */
export function groupByTxHash<T extends { transaction_hash?: string | null; tx_hash?: string | null }>(
  items: T[],
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const hash = txHashOf(item);
    if (!hash) continue;
    const bucket = map.get(hash);
    if (bucket) bucket.push(item);
    else map.set(hash, [item]);
  }
  return map;
}
