/**
 * Blockscout v2 provider.
 *
 * Server-only. Pulls the wallet's full history — transactions, token
 * transfers, internal transactions and logs — plus verified ABIs and token
 * metadata. Pagination follows `next_page_params` with a hard page cap so a
 * misbehaving cursor cannot loop forever.
 */

import "server-only";

import { getChainConfig, type SupportedChainId } from "@/lib/config/chains";
import { fetchJson } from "@/lib/net/http";
import {
  bsAddressSchema,
  bsInternalTxSchema,
  bsLogSchema,
  bsNftItemSchema,
  bsSmartContractSchema,
  bsTokenBalancesSchema,
  bsTokenInfoSchema,
  bsTokenTransferSchema,
  bsTransactionSchema,
  paginated,
  type BsAddress,
  type BsInternalTx,
  type BsLog,
  type BsSmartContract,
  type BsTokenInfo,
  type BsTokenTransfer,
  type BsTransaction,
} from "@/lib/schemas/blockscout";
import type { z } from "zod";

const MAX_PAGES = 40;

function apiBase(chainId: SupportedChainId): string {
  const base = getChainConfig(chainId).blockscoutApi;
  if (!base) throw new Error(`No Blockscout API configured for chain ${chainId}`);
  return base.replace(/\/$/, "");
}

function providerName(chainId: SupportedChainId): string {
  return `blockscout:${getChainConfig(chainId).key}`;
}

function authHeaders(): Record<string, string> {
  const key = process.env["BLOCKSCOUT_API_KEY"];
  return key && key.trim() !== "" ? { "x-api-key": key.trim() } : {};
}

/**
 * Walk a paginated Blockscout collection. Stops at `maxPages`, when the cursor
 * disappears, or when `stopWhen` says the caller has everything it needs.
 */
async function paginate<T>(
  chainId: SupportedChainId,
  path: string,
  item: z.ZodType<T>,
  opts: { force?: boolean; maxPages?: number; stopWhen?: (batch: T[]) => boolean } = {},
): Promise<{ items: T[]; truncated: boolean }> {
  const schema = paginated(item);
  const base = apiBase(chainId);
  const limit = opts.maxPages ?? MAX_PAGES;
  const collected: T[] = [];
  let params: Record<string, unknown> | null = null;
  let truncated = false;

  for (let page = 0; page < limit; page += 1) {
    const url = new URL(`${base}${path}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== null && v !== undefined) url.searchParams.set(k, String(v));
      }
    }
    const response = await fetchJson(url.toString(), {
      provider: providerName(chainId),
      schema,
      headers: authHeaders(),
      ...(opts.force !== undefined ? { force: opts.force } : {}),
    });
    const batch = (response.items ?? []) as T[];
    collected.push(...batch);

    if (opts.stopWhen?.(batch)) break;
    const next = response.next_page_params;
    if (!next || Object.keys(next).length === 0) {
      params = null;
      break;
    }
    params = next;
    if (page === limit - 1) truncated = true;
  }

  return { items: collected, truncated: truncated && params !== null };
}

export async function getAddress(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<BsAddress> {
  return fetchJson(`${apiBase(chainId)}/addresses/${address}`, {
    provider: providerName(chainId),
    schema: bsAddressSchema,
    headers: authHeaders(),
    force,
  });
}

export async function getTransactions(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<{ items: BsTransaction[]; truncated: boolean }> {
  return paginate(chainId, `/addresses/${address}/transactions`, bsTransactionSchema, {
    force,
  });
}

export async function getTokenTransfers(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<{ items: BsTokenTransfer[]; truncated: boolean }> {
  return paginate(chainId, `/addresses/${address}/token-transfers`, bsTokenTransferSchema, {
    force,
  });
}

export async function getInternalTransactions(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<{ items: BsInternalTx[]; truncated: boolean }> {
  return paginate(
    chainId,
    `/addresses/${address}/internal-transactions`,
    bsInternalTxSchema,
    { force },
  );
}

export async function getAddressLogs(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<{ items: BsLog[]; truncated: boolean }> {
  return paginate(chainId, `/addresses/${address}/logs`, bsLogSchema, {
    force,
    maxPages: 20,
  });
}

export async function getTransactionLogs(
  chainId: SupportedChainId,
  hash: string,
  force = false,
): Promise<BsLog[]> {
  const result = await paginate(chainId, `/transactions/${hash}/logs`, bsLogSchema, {
    force,
    maxPages: 5,
  });
  return result.items;
}

export async function getNftHoldings(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<z.infer<typeof bsNftItemSchema>[]> {
  const result = await paginate(chainId, `/addresses/${address}/nft`, bsNftItemSchema, {
    force,
    maxPages: 10,
  });
  return result.items;
}

export async function getTokenBalances(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<z.infer<typeof bsTokenBalancesSchema>> {
  return fetchJson(`${apiBase(chainId)}/addresses/${address}/token-balances`, {
    provider: providerName(chainId),
    schema: bsTokenBalancesSchema,
    headers: authHeaders(),
    force,
  });
}

/** Verified source/ABI for a contract. Throws if the explorer 404s it. */
export async function getSmartContract(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<BsSmartContract> {
  return fetchJson(`${apiBase(chainId)}/smart-contracts/${address}`, {
    provider: providerName(chainId),
    schema: bsSmartContractSchema,
    headers: authHeaders(),
    force,
    // Verified source rarely changes — cache hard.
    ttlMs: 24 * 60 * 60 * 1000,
  });
}

export async function getTokenInfo(
  chainId: SupportedChainId,
  address: string,
  force = false,
): Promise<BsTokenInfo> {
  return fetchJson(`${apiBase(chainId)}/tokens/${address}`, {
    provider: providerName(chainId),
    schema: bsTokenInfoSchema,
    headers: authHeaders(),
    force,
  });
}
