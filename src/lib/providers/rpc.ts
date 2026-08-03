/**
 * viem clients for direct EVM reads.
 *
 * Used for things the explorer cannot answer: live token balances, decimals,
 * ownership, panel/anchor contract state and Uniswap-style pool reserves. The
 * public Robinhood RPC is rate limited, so `ALCHEMY_ROBINHOOD_RPC_URL` (or any
 * dedicated endpoint) is preferred automatically when configured.
 */

import "server-only";

import {
  createPublicClient,
  erc20Abi,
  http,
  type Address,
  type PublicClient,
} from "viem";
import {
  getChainConfig,
  type SupportedChainId,
} from "@/lib/config/chains";

const clients = new Map<number, PublicClient>();

export function getPublicClient(chainId: SupportedChainId): PublicClient {
  const existing = clients.get(chainId);
  if (existing) return existing;

  const config = getChainConfig(chainId);
  const client = createPublicClient({
    chain: config.chain,
    transport: http(config.rpcUrl, {
      // viem retries transport-level failures; the batch window collapses the
      // many small reads a page needs into a handful of RPC round trips.
      retryCount: 3,
      retryDelay: 500,
      timeout: 20_000,
      batch: { wait: 20 },
    }),
  }) as PublicClient;

  clients.set(chainId, client);
  return client;
}

/**
 * Confirm the endpoint really serves the chain we think it does. Guards
 * against a misconfigured env var pointing at the wrong network — which would
 * otherwise produce confidently wrong accounting.
 */
export async function verifyChainId(
  chainId: SupportedChainId,
): Promise<{ ok: boolean; reported: number | null; error?: string }> {
  try {
    const reported = await getPublicClient(chainId).getChainId();
    return { ok: reported === chainId, reported };
  } catch (error) {
    return {
      ok: false,
      reported: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export const erc721Abi = [
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "name",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
  },
  {
    type: "function",
    name: "tokenOfOwnerByIndex",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "index", type: "uint256" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "supportsInterface",
    stateMutability: "view",
    inputs: [{ name: "interfaceId", type: "bytes4" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

/** ERC-165 interface ids, used to prove a contract really is ERC-721/1155. */
export const INTERFACE_IDS = {
  erc721: "0x80ac58cd",
  erc1155: "0xd9b67a26",
  erc721Metadata: "0x5b5e139f",
} as const;

export interface Erc20Meta {
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: bigint | null;
}

/**
 * Read ERC-20 metadata straight from the contract.
 *
 * Note for callers: a matching name/symbol proves NOTHING about authenticity —
 * spoof tokens copy both freely. Use this for decimals and supply, and rely on
 * src/lib/discovery/derp.ts for identity.
 */
export async function readErc20Meta(
  chainId: SupportedChainId,
  address: string,
): Promise<Erc20Meta> {
  const client = getPublicClient(chainId);
  const token = address as Address;
  const [name, symbol, decimals, totalSupply] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "name" }).catch(() => null),
    client
      .readContract({ address: token, abi: erc20Abi, functionName: "symbol" })
      .catch(() => null),
    client
      .readContract({ address: token, abi: erc20Abi, functionName: "decimals" })
      .catch(() => null),
    client
      .readContract({ address: token, abi: erc20Abi, functionName: "totalSupply" })
      .catch(() => null),
  ]);
  return {
    address: address.toLowerCase(),
    name: name as string | null,
    symbol: symbol as string | null,
    decimals: decimals === null ? null : Number(decimals),
    totalSupply: totalSupply as bigint | null,
  };
}

export async function readErc20Balance(
  chainId: SupportedChainId,
  token: string,
  owner: string,
): Promise<bigint> {
  return getPublicClient(chainId).readContract({
    address: token as Address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner as Address],
  });
}

export async function readNativeBalance(
  chainId: SupportedChainId,
  address: string,
): Promise<bigint> {
  return getPublicClient(chainId).getBalance({ address: address as Address });
}

/** True when the contract advertises the interface via ERC-165. */
export async function supportsInterface(
  chainId: SupportedChainId,
  address: string,
  interfaceId: string,
): Promise<boolean> {
  try {
    return (await getPublicClient(chainId).readContract({
      address: address as Address,
      abi: erc721Abi,
      functionName: "supportsInterface",
      args: [interfaceId as `0x${string}`],
    })) as boolean;
  } catch {
    return false;
  }
}

export async function hasBytecode(
  chainId: SupportedChainId,
  address: string,
): Promise<boolean> {
  try {
    const code = await getPublicClient(chainId).getCode({ address: address as Address });
    return code !== undefined && code !== "0x" && code.length > 2;
  } catch {
    return false;
  }
}
