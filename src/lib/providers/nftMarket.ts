/**
 * NFT marketplace data: floor, best collection offer, token-specific offers
 * and recent comparable sales.
 *
 * A floor LISTING is an ask, not proceeds. Everything here is reported as raw
 * market observations; converting them into a conservative liquidation value
 * (net of the 5% creator royalty, marketplace fee, slippage and gas) is done
 * in src/lib/calc/liquidation.ts so the haircut is explicit and testable.
 */

import "server-only";

import { z } from "zod";
import { fetchJson } from "@/lib/net/http";
import { measured, unavailable, type Measured } from "@/lib/domain/provenance";

function base(name: string, fallback: string): string {
  const value = process.env[name];
  return (value && value.trim() !== "" ? value.trim() : fallback).replace(/\/$/, "");
}

function reservoirHeaders(): Record<string, string> {
  const key = process.env["RESERVOIR_API_KEY"];
  return key && key.trim() !== "" ? { "x-api-key": key.trim() } : {};
}

function openseaHeaders(): Record<string, string> {
  const key = process.env["OPENSEA_API_KEY"];
  return key && key.trim() !== "" ? { "x-api-key": key.trim() } : {};
}

const reservoirCollectionSchema = z
  .object({
    collections: z.array(
      z
        .object({
          id: z.string().nullish(),
          name: z.string().nullish(),
          floorAsk: z
            .object({ price: z.object({ amount: z.object({ native: z.number().nullish(), usd: z.number().nullish() }).loose() }).loose().nullish() })
            .loose()
            .nullish(),
          topBid: z
            .object({ price: z.object({ amount: z.object({ native: z.number().nullish(), usd: z.number().nullish() }).loose() }).loose().nullish() })
            .loose()
            .nullish(),
          volume: z.record(z.string(), z.number().nullish()).nullish(),
          tokenCount: z.union([z.string(), z.number()]).nullish(),
          onSaleCount: z.union([z.string(), z.number()]).nullish(),
        })
        .loose(),
    ),
  })
  .loose();

const reservoirSalesSchema = z
  .object({
    sales: z.array(
      z
        .object({
          token: z.object({ tokenId: z.string().nullish() }).loose().nullish(),
          price: z
            .object({ amount: z.object({ native: z.number().nullish(), usd: z.number().nullish() }).loose() })
            .loose()
            .nullish(),
          timestamp: z.number().nullish(),
        })
        .loose(),
    ),
  })
  .loose();

const openseaCollectionStatsSchema = z
  .object({
    total: z
      .object({
        floor_price: z.number().nullish(),
        volume: z.number().nullish(),
        num_owners: z.number().nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();

export interface ComparableSale {
  tokenId: string | null;
  priceNative: number | null;
  priceUsd: number | null;
  at: Date | null;
}

export interface NftCollectionMarket {
  /** Lowest ask, in the marketplace's native currency (ETH or APE). */
  floorNative: Measured<number>;
  /** Best standing collection-wide bid — the realistic instant-sale price. */
  bestOfferNative: Measured<number>;
  volume24hNative: Measured<number>;
  listedCount: Measured<number>;
  tokenCount: Measured<number>;
  comparableSales: ComparableSale[];
  provider: string | null;
  attemptErrors: { name: string; message: string }[];
}

function emptyMarket(reason: string): NftCollectionMarket {
  return {
    floorNative: unavailable<number>(reason),
    bestOfferNative: unavailable<number>(reason),
    volume24hNative: unavailable<number>(reason),
    listedCount: unavailable<number>(reason),
    tokenCount: unavailable<number>(reason),
    comparableSales: [],
    provider: null,
    attemptErrors: [],
  };
}

/**
 * Collection-level market data. Reservoir first (it exposes top bids, which
 * matter far more than floor asks for liquidation), OpenSea as a fallback.
 */
export async function getCollectionMarket(
  contractAddress: string | null,
  opts: { chainSlug?: string; openseaSlug?: string } = {},
): Promise<NftCollectionMarket> {
  if (!contractAddress) {
    return emptyMarket(
      "NFT collection contract not yet identified — no marketplace data can be attributed.",
    );
  }

  const errors: { name: string; message: string }[] = [];

  // --- Reservoir -----------------------------------------------------------
  try {
    const url = `${base("RESERVOIR_API_BASE", "https://api.reservoir.tools")}/collections/v7?contract=${contractAddress}`;
    const data = await fetchJson(url, {
      provider: "reservoir",
      schema: reservoirCollectionSchema,
      headers: reservoirHeaders(),
    });
    const collection = data.collections[0];
    if (collection) {
      const floor = collection.floorAsk?.price?.amount?.native ?? null;
      const bid = collection.topBid?.price?.amount?.native ?? null;
      const vol = collection.volume?.["1day"] ?? null;

      let comparableSales: ComparableSale[] = [];
      try {
        const salesUrl = `${base("RESERVOIR_API_BASE", "https://api.reservoir.tools")}/sales/v6?contract=${contractAddress}&limit=20`;
        const sales = await fetchJson(salesUrl, {
          provider: "reservoir",
          schema: reservoirSalesSchema,
          headers: reservoirHeaders(),
        });
        comparableSales = sales.sales.map((s) => ({
          tokenId: s.token?.tokenId ?? null,
          priceNative: s.price?.amount?.native ?? null,
          priceUsd: s.price?.amount?.usd ?? null,
          at: s.timestamp ? new Date(s.timestamp * 1000) : null,
        }));
      } catch (error) {
        errors.push({
          name: "reservoir-sales",
          message: error instanceof Error ? error.message : String(error),
        });
      }

      const now = new Date();
      const mk = (v: number | null, what: string): Measured<number> =>
        v === null || !Number.isFinite(v)
          ? unavailable<number>(`${what} not reported by Reservoir`)
          : measured(v, {
              source: "ESTIMATED",
              confidence: "MEDIUM",
              asOf: now,
              provider: "reservoir",
            });

      return {
        floorNative: mk(floor, "Floor ask"),
        bestOfferNative: mk(bid, "Best collection offer"),
        volume24hNative: mk(vol ?? null, "24h volume"),
        listedCount: mk(
          collection.onSaleCount === null || collection.onSaleCount === undefined
            ? null
            : Number(collection.onSaleCount),
          "Listed count",
        ),
        tokenCount: mk(
          collection.tokenCount === null || collection.tokenCount === undefined
            ? null
            : Number(collection.tokenCount),
          "Token count",
        ),
        comparableSales,
        provider: "reservoir",
        attemptErrors: errors,
      };
    }
    errors.push({ name: "reservoir", message: "No collection returned for this contract" });
  } catch (error) {
    errors.push({
      name: "reservoir",
      message: error instanceof Error ? error.message : String(error),
    });
  }

  // --- OpenSea fallback (floor only; no reliable top-bid on this endpoint) --
  if (opts.openseaSlug) {
    try {
      const url = `${base("OPENSEA_API_BASE", "https://api.opensea.io/api/v2")}/collections/${opts.openseaSlug}/stats`;
      const data = await fetchJson(url, {
        provider: "opensea",
        schema: openseaCollectionStatsSchema,
        headers: openseaHeaders(),
      });
      const floor = data.total?.floor_price ?? null;
      if (floor !== null && Number.isFinite(floor)) {
        return {
          ...emptyMarket("Only a floor price was available from OpenSea"),
          floorNative: measured(floor, {
            source: "ESTIMATED",
            confidence: "MEDIUM",
            asOf: new Date(),
            provider: "opensea",
            note: "Floor ask only — this is a listing price, not achievable proceeds",
          }),
          provider: "opensea",
          attemptErrors: errors,
        };
      }
      errors.push({ name: "opensea", message: "No floor price in stats payload" });
    } catch (error) {
      errors.push({
        name: "opensea",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    ...emptyMarket(
      `No NFT marketplace data available. Tried: ${errors.map((e) => e.name).join(", ") || "none"}. Add RESERVOIR_API_KEY / OPENSEA_API_KEY, or set a manual floor override in Settings.`,
    ),
    attemptErrors: errors,
  };
}

const reservoirTokenBidSchema = z
  .object({
    orders: z.array(
      z
        .object({
          price: z
            .object({ amount: z.object({ native: z.number().nullish() }).loose() })
            .loose()
            .nullish(),
        })
        .loose(),
    ),
  })
  .loose();

/** Best standing offer on one specific token id. */
export async function getTokenBestOffer(
  contractAddress: string,
  tokenId: string,
): Promise<Measured<number>> {
  try {
    const url = `${base("RESERVOIR_API_BASE", "https://api.reservoir.tools")}/orders/bids/v6?token=${contractAddress}:${tokenId}&limit=1&sortBy=price`;
    const data = await fetchJson(url, {
      provider: "reservoir",
      schema: reservoirTokenBidSchema,
      headers: reservoirHeaders(),
    });
    const price = data.orders[0]?.price?.amount?.native ?? null;
    if (price === null || !Number.isFinite(price)) {
      return unavailable<number>(`No standing offer found for token #${tokenId}`);
    }
    return measured(price, {
      source: "ESTIMATED",
      confidence: "MEDIUM",
      asOf: new Date(),
      provider: "reservoir",
    });
  } catch (error) {
    return unavailable<number>(
      `Token offer lookup failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
