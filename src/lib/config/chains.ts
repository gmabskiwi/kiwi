/**
 * Chain configuration.
 *
 * Both chains were verified against current official documentation rather than
 * copied from a stale hardcoded list:
 *  - Robinhood Chain: id 4663, Arbitrum Orbit L2 settling to Ethereum, gas in
 *    ETH, RPC rpc.mainnet.chain.robinhood.com, Blockscout explorer at
 *    robinhoodchain.blockscout.com (docs.robinhood.com/chain/connecting).
 *  - ApeChain: id 33139, Caldera-operated, gas in APE, RPC
 *    apechain.calderachain.xyz/http, explorer apechain.calderaexplorer.xyz
 *    (docs.apechain.com). Verified 2026-08 — chain id confirmed as 33139.
 *
 * `verifyChainIds()` re-checks the id via eth_chainId at runtime so a provider
 * swap or a docs drift is caught rather than assumed.
 */

import { defineChain, type Chain } from "viem";

export const ROBINHOOD_CHAIN_ID = 4663;
export const APECHAIN_CHAIN_ID = 33139;

export type SupportedChainId = typeof ROBINHOOD_CHAIN_ID | typeof APECHAIN_CHAIN_ID;

export const robinhoodChain: Chain = defineChain({
  id: ROBINHOOD_CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc.mainnet.chain.robinhood.com"] },
  },
  blockExplorers: {
    default: {
      name: "Blockscout",
      url: "https://robinhoodchain.blockscout.com",
      apiUrl: "https://robinhoodchain.blockscout.com/api/v2",
    },
  },
});

export const apeChain: Chain = defineChain({
  id: APECHAIN_CHAIN_ID,
  name: "ApeChain",
  nativeCurrency: { name: "ApeCoin", symbol: "APE", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://apechain.calderachain.xyz/http"] },
  },
  blockExplorers: {
    default: {
      name: "ApeChain Explorer",
      url: "https://apechain.calderaexplorer.xyz",
      apiUrl: "https://apechain.calderaexplorer.xyz/api/v2",
    },
  },
});

export interface ChainConfig {
  chainId: SupportedChainId;
  key: "robinhood" | "apechain";
  name: string;
  chain: Chain;
  nativeSymbol: "ETH" | "APE";
  rpcUrl: string;
  /** Blockscout-style v2 REST base, when the chain has one. */
  blockscoutApi: string | null;
  /** Etherscan-style API base, when the chain has one. */
  etherscanApi: string | null;
  etherscanApiKey: string | null;
  explorerUrl: string;
  /** True when a dedicated (non rate-limited) RPC was configured. */
  dedicatedRpc: boolean;
}

function env(name: string): string | null {
  const value = process.env[name];
  return value && value.trim() !== "" ? value.trim() : null;
}

export function getChainConfigs(): Record<SupportedChainId, ChainConfig> {
  const alchemyRobinhood = env("ALCHEMY_ROBINHOOD_RPC_URL");
  return {
    [ROBINHOOD_CHAIN_ID]: {
      chainId: ROBINHOOD_CHAIN_ID,
      key: "robinhood",
      name: "Robinhood Chain",
      chain: robinhoodChain,
      nativeSymbol: "ETH",
      rpcUrl:
        alchemyRobinhood ??
        env("ROBINHOOD_RPC_URL") ??
        "https://rpc.mainnet.chain.robinhood.com",
      blockscoutApi:
        env("ROBINHOOD_BLOCKSCOUT_API") ?? "https://robinhoodchain.blockscout.com/api/v2",
      etherscanApi: null,
      etherscanApiKey: null,
      explorerUrl: "https://robinhoodchain.blockscout.com",
      dedicatedRpc: alchemyRobinhood !== null,
    },
    [APECHAIN_CHAIN_ID]: {
      chainId: APECHAIN_CHAIN_ID,
      key: "apechain",
      name: "ApeChain",
      chain: apeChain,
      nativeSymbol: "APE",
      rpcUrl: env("APECHAIN_RPC_URL") ?? "https://apechain.calderachain.xyz/http",
      blockscoutApi:
        env("APECHAIN_EXPLORER_API") ?? "https://apechain.calderaexplorer.xyz/api/v2",
      etherscanApi: env("APESCAN_API_BASE") ?? "https://api.apescan.io/api",
      etherscanApiKey: env("APESCAN_API_KEY"),
      explorerUrl: "https://apechain.calderaexplorer.xyz",
      dedicatedRpc: env("APECHAIN_RPC_URL") !== null,
    },
  };
}

export function getChainConfig(chainId: number): ChainConfig {
  const configs = getChainConfigs();
  const config = configs[chainId as SupportedChainId];
  if (!config) throw new Error(`Unsupported chain id: ${chainId}`);
  return config;
}

export function txExplorerUrl(chainId: number, hash: string): string {
  return `${getChainConfig(chainId).explorerUrl}/tx/${hash}`;
}

export function addressExplorerUrl(chainId: number, address: string): string {
  return `${getChainConfig(chainId).explorerUrl}/address/${address}`;
}

export function tokenExplorerUrl(chainId: number, address: string): string {
  return `${getChainConfig(chainId).explorerUrl}/token/${address}`;
}
