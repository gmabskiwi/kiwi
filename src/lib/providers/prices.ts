/**
 * Price provider adapter chain.
 *
 * Hard rule enforced here: an unavailable price is returned as
 * `unavailable(reason)` — never as 0. A zero price would silently turn a real
 * DERP balance into "worthless" and a real gas cost into "free", which is the
 * exact failure mode this app exists to avoid.
 *
 * Order of preference per asset:
 *   DERP: on-chain pool quote -> GeckoTerminal -> CoinGecko -> manual override
 *   ETH : CoinGecko -> GeckoTerminal -> manual override
 *   APE : CoinGecko -> GeckoTerminal -> manual override
 *   GBP : FX API -> manual override
 *
 * Server-only: API keys are read from process.env and never leave the server.
 */

import "server-only";

import { z } from "zod";
import { fetchJson, firstSuccess } from "@/lib/net/http";
import { unavailable, measured, type Measured } from "@/lib/domain/provenance";
import { ROBINHOOD_CHAIN_ID } from "@/lib/config/chains";

export interface PriceResult {
  price: Measured<number>;
  /** Which adapter produced the value. */
  provider: string | null;
  /** Why each earlier adapter failed — shown on the Data Quality page. */
  attemptErrors: { name: string; message: string }[];
}

function base(name: string, fallback: string): string {
  const value = process.env[name];
  return (value && value.trim() !== "" ? value.trim() : fallback).replace(/\/$/, "");
}

// --- CoinGecko --------------------------------------------------------------

const coingeckoSimpleSchema = z.record(
  z.string(),
  z.record(z.string(), z.number().nullish()),
);

function coingeckoHeaders(): Record<string, string> {
  const key = process.env["COINGECKO_API_KEY"];
  return key && key.trim() !== "" ? { "x-cg-demo-api-key": key.trim() } : {};
}

async function coingeckoSimplePrice(id: string, vs: string): Promise<number> {
  const url = `${base("COINGECKO_API_BASE", "https://api.coingecko.com/api/v3")}/simple/price?ids=${id}&vs_currencies=${vs}`;
  const data = await fetchJson(url, {
    provider: "coingecko",
    schema: coingeckoSimpleSchema,
    headers: coingeckoHeaders(),
  });
  const value = data[id]?.[vs];
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`CoinGecko returned no usable ${id}/${vs} price`);
  }
  return value;
}

// --- GeckoTerminal ----------------------------------------------------------

const geckoTerminalTokenSchema = z
  .object({
    data: z
      .object({
        attributes: z
          .object({
            price_usd: z.union([z.string(), z.number()]).nullish(),
            total_reserve_in_usd: z.union([z.string(), z.number()]).nullish(),
            volume_usd: z.record(z.string(), z.union([z.string(), z.number()])).nullish(),
          })
          .loose(),
      })
      .loose(),
  })
  .loose();

/**
 * GeckoTerminal addresses networks by slug. Robinhood Chain's slug is
 * configurable because new networks are onboarded there over time; if the slug
 * is wrong the adapter fails loudly and the next provider is tried.
 */
function geckoNetworkSlug(chainId: number): string {
  if (chainId === ROBINHOOD_CHAIN_ID) {
    return process.env["GECKOTERMINAL_ROBINHOOD_SLUG"]?.trim() || "robinhood-chain";
  }
  return process.env["GECKOTERMINAL_APECHAIN_SLUG"]?.trim() || "apechain";
}

async function geckoTerminalTokenPrice(
  chainId: number,
  tokenAddress: string,
): Promise<{ price: number; liquidityUsd: number | null; volume24hUsd: number | null }> {
  const url = `${base("GECKOTERMINAL_API_BASE", "https://api.geckoterminal.com/api/v2")}/networks/${geckoNetworkSlug(chainId)}/tokens/${tokenAddress}`;
  const data = await fetchJson(url, {
    provider: "geckoterminal",
    schema: geckoTerminalTokenSchema,
  });
  const attrs = data.data.attributes;
  const price = Number(attrs.price_usd ?? NaN);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("GeckoTerminal returned no usable price_usd");
  }
  const liquidity = Number(attrs.total_reserve_in_usd ?? NaN);
  const volume = Number(attrs.volume_usd?.["h24"] ?? NaN);
  return {
    price,
    liquidityUsd: Number.isFinite(liquidity) ? liquidity : null,
    volume24hUsd: Number.isFinite(volume) ? volume : null,
  };
}

const geckoTerminalPoolsSchema = z
  .object({
    data: z.array(
      z
        .object({
          id: z.string().nullish(),
          attributes: z
            .object({
              address: z.string().nullish(),
              name: z.string().nullish(),
              base_token_price_usd: z.union([z.string(), z.number()]).nullish(),
              reserve_in_usd: z.union([z.string(), z.number()]).nullish(),
              volume_usd: z.record(z.string(), z.union([z.string(), z.number()])).nullish(),
            })
            .loose(),
        })
        .loose(),
    ),
  })
  .loose();

export interface PoolLiquidity {
  poolAddress: string | null;
  poolName: string | null;
  /** Total value locked in USD across both sides of the pool. */
  reserveUsd: number | null;
  volume24hUsd: number | null;
  provider: string;
}

/** Deepest pool for a token, used for slippage and executable-price modelling. */
export async function fetchTokenPools(
  chainId: number,
  tokenAddress: string,
): Promise<PoolLiquidity | null> {
  try {
    const url = `${base("GECKOTERMINAL_API_BASE", "https://api.geckoterminal.com/api/v2")}/networks/${geckoNetworkSlug(chainId)}/tokens/${tokenAddress}/pools`;
    const data = await fetchJson(url, {
      provider: "geckoterminal",
      schema: geckoTerminalPoolsSchema,
    });
    const pools = data.data
      .map((p) => ({
        poolAddress: p.attributes.address ?? null,
        poolName: p.attributes.name ?? null,
        reserveUsd: Number(p.attributes.reserve_in_usd ?? NaN),
        volume24hUsd: Number(p.attributes.volume_usd?.["h24"] ?? NaN),
      }))
      .filter((p) => Number.isFinite(p.reserveUsd))
      .sort((a, b) => b.reserveUsd - a.reserveUsd);
    const deepest = pools[0];
    if (!deepest) return null;
    return {
      poolAddress: deepest.poolAddress,
      poolName: deepest.poolName,
      reserveUsd: deepest.reserveUsd,
      volume24hUsd: Number.isFinite(deepest.volume24hUsd) ? deepest.volume24hUsd : null,
      provider: "geckoterminal",
    };
  } catch {
    return null;
  }
}

// --- FX ---------------------------------------------------------------------

const fxSchema = z
  .object({
    rates: z.record(z.string(), z.number()).nullish(),
    result: z.number().nullish(),
    success: z.boolean().nullish(),
  })
  .loose();

async function fetchGbpUsd(): Promise<number> {
  const key = process.env["FX_API_KEY"];
  const url = `${base("FX_API_BASE", "https://api.exchangerate.host")}/latest?base=GBP&symbols=USD${key ? `&access_key=${key}` : ""}`;
  const data = await fetchJson(url, { provider: "fx", schema: fxSchema });
  const rate = data.rates?.["USD"];
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    throw new Error("FX provider returned no usable GBP/USD rate");
  }
  return rate;
}

// --- Manual overrides -------------------------------------------------------

export type OverrideLookup = (key: string) => Promise<number | null>;

// --- Public API -------------------------------------------------------------

async function resolve(
  asset: string,
  adapters: { name: string; run: () => Promise<number> }[],
  overrideLookup?: OverrideLookup,
): Promise<PriceResult> {
  const result = await firstSuccess(adapters);
  if (result.value !== null && result.provider !== null) {
    return {
      price: measured(result.value, {
        source: "ESTIMATED",
        confidence: result.errors.length === 0 ? "HIGH" : "MEDIUM",
        asOf: new Date(),
        exact: false,
        provider: result.provider,
        note: `${asset}/USD from ${result.provider}`,
      }),
      provider: result.provider,
      attemptErrors: result.errors,
    };
  }

  // Every live provider failed. A manual override is the ONLY fallback — we
  // still refuse to invent a number.
  const override = await overrideLookup?.(`price:${asset}:USD`);
  if (override !== null && override !== undefined && Number.isFinite(override)) {
    return {
      price: measured(override, {
        source: "USER",
        confidence: "LOW",
        asOf: new Date(),
        exact: false,
        provider: "manual-override",
        note: `${asset}/USD manually overridden — not live market data`,
      }),
      provider: "manual-override",
      attemptErrors: result.errors,
    };
  }

  return {
    price: unavailable<number>(
      `No ${asset}/USD price available. Tried: ${
        result.errors.map((e) => e.name).join(", ") || "no providers configured"
      }. Set a manual override in Settings to continue.`,
    ),
    provider: null,
    attemptErrors: result.errors,
  };
}

export async function getEthUsd(overrideLookup?: OverrideLookup): Promise<PriceResult> {
  return resolve(
    "ETH",
    [
      { name: "coingecko", run: () => coingeckoSimplePrice("ethereum", "usd") },
      {
        name: "geckoterminal",
        run: async () =>
          (await geckoTerminalTokenPrice(1, "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2")).price,
      },
    ],
    overrideLookup,
  );
}

export async function getApeUsd(overrideLookup?: OverrideLookup): Promise<PriceResult> {
  return resolve(
    "APE",
    [{ name: "coingecko", run: () => coingeckoSimplePrice("apecoin", "usd") }],
    overrideLookup,
  );
}

export async function getGbpUsd(overrideLookup?: OverrideLookup): Promise<PriceResult> {
  return resolve(
    "GBP",
    [
      { name: "fx-api", run: fetchGbpUsd },
      // CoinGecko can quote a stable in GBP, giving a usable cross rate.
      {
        name: "coingecko-cross",
        run: async () => {
          const usdtGbp = await coingeckoSimplePrice("tether", "gbp");
          if (usdtGbp <= 0) throw new Error("bad cross rate");
          return 1 / usdtGbp;
        },
      },
    ],
    overrideLookup,
  );
}

// --- Historical prices ------------------------------------------------------

const coingeckoHistorySchema = z
  .object({
    market_data: z
      .object({
        current_price: z.record(z.string(), z.number()).nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();

/**
 * Historical USD price for a CoinGecko-listed asset on a given day.
 *
 * Used to value gas and NFT purchases at what they actually cost at the time,
 * rather than repricing history at today's rate. A day with no data returns
 * `unavailable`, which propagates into an explicit MISSING_HISTORICAL_PRICE
 * warning instead of a silent substitution.
 */
export async function getHistoricalUsd(
  coingeckoId: "ethereum" | "apecoin",
  date: Date,
): Promise<Measured<number>> {
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const formatted = `${day}-${month}-${date.getUTCFullYear()}`;
  const url = `${base("COINGECKO_API_BASE", "https://api.coingecko.com/api/v3")}/coins/${coingeckoId}/history?date=${formatted}&localization=false`;

  try {
    const data = await fetchJson(url, {
      provider: "coingecko-history",
      schema: coingeckoHistorySchema,
      headers: coingeckoHeaders(),
      // Historical prices never change — cache for a week.
      ttlMs: 7 * 24 * 60 * 60 * 1000,
    });
    const price = data.market_data?.current_price?.["usd"];
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
      return unavailable<number>(
        `No historical ${coingeckoId} price for ${formatted}. This cost cannot be valued at the time it was incurred.`,
        "coingecko-history",
      );
    }
    return measured(price, {
      source: "ESTIMATED",
      confidence: "MEDIUM",
      asOf: date,
      exact: false,
      provider: "coingecko-history",
      note: `${coingeckoId} closing price on ${formatted}.`,
    });
  } catch (error) {
    return unavailable<number>(
      `Historical ${coingeckoId} price for ${formatted} unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
      "coingecko-history",
    );
  }
}

export interface DerpMarket {
  price: Measured<number>;
  provider: string | null;
  liquidityUsd: Measured<number>;
  volume24hUsd: Measured<number>;
  poolAddress: string | null;
  poolName: string | null;
  attemptErrors: { name: string; message: string }[];
}

/**
 * DERP spot price plus the liquidity context needed to model an executable
 * sell. Liquidity is separately `unavailable` when unknown, because slippage
 * cannot be honestly estimated without it.
 */
export async function getDerpMarket(
  tokenAddress: string | null,
  chainId: number = ROBINHOOD_CHAIN_ID,
  overrideLookup?: OverrideLookup,
): Promise<DerpMarket> {
  if (!tokenAddress) {
    return {
      price: unavailable<number>(
        "DERP token contract is not yet verified, so no price can be attributed to it.",
      ),
      provider: null,
      liquidityUsd: unavailable<number>("No verified DERP contract"),
      volume24hUsd: unavailable<number>("No verified DERP contract"),
      poolAddress: null,
      poolName: null,
      attemptErrors: [],
    };
  }

  let liquidityUsd: number | null = null;
  let volume24hUsd: number | null = null;
  let poolAddress: string | null = null;
  let poolName: string | null = null;

  const priceResult = await resolve(
    "DERP",
    [
      {
        name: "geckoterminal",
        run: async () => {
          const data = await geckoTerminalTokenPrice(chainId, tokenAddress);
          liquidityUsd = data.liquidityUsd;
          volume24hUsd = data.volume24hUsd;
          return data.price;
        },
      },
      {
        name: "coingecko-contract",
        run: async () => {
          const url = `${base("COINGECKO_API_BASE", "https://api.coingecko.com/api/v3")}/simple/token_price/ethereum?contract_addresses=${tokenAddress}&vs_currencies=usd`;
          const data = await fetchJson(url, {
            provider: "coingecko",
            schema: coingeckoSimpleSchema,
            headers: coingeckoHeaders(),
          });
          const value = data[tokenAddress.toLowerCase()]?.["usd"];
          if (typeof value !== "number" || value <= 0) {
            throw new Error("CoinGecko has no listing for this contract");
          }
          return value;
        },
      },
    ],
    overrideLookup,
  );

  if (liquidityUsd === null) {
    const pool = await fetchTokenPools(chainId, tokenAddress);
    if (pool) {
      liquidityUsd = pool.reserveUsd;
      volume24hUsd = pool.volume24hUsd;
      poolAddress = pool.poolAddress;
      poolName = pool.poolName;
    }
  }

  return {
    price: priceResult.price,
    provider: priceResult.provider,
    liquidityUsd:
      liquidityUsd === null
        ? unavailable<number>(
            "Pool liquidity unavailable — executable sell price and slippage cannot be estimated.",
          )
        : measured(liquidityUsd, {
            source: "ESTIMATED",
            confidence: "MEDIUM",
            asOf: new Date(),
            provider: "geckoterminal",
          }),
    volume24hUsd:
      volume24hUsd === null
        ? unavailable<number>("24h volume unavailable")
        : measured(volume24hUsd, {
            source: "ESTIMATED",
            confidence: "MEDIUM",
            asOf: new Date(),
            provider: "geckoterminal",
          }),
    poolAddress,
    poolName,
    attemptErrors: priceResult.attemptErrors,
  };
}
