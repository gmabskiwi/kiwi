import { describe, expect, it } from "vitest";
import {
  allocate,
  buildCostBasis,
  sunkCostBasis,
  totalCostBasis,
  type CostBasisTxInput,
} from "@/lib/calc/costBasis";
import { splitByWeights, splitEqually } from "@/lib/domain/money";

const ETH = (value: string): bigint => BigInt(Math.round(Number(value) * 1e18));

function tx(overrides: Partial<CostBasisTxInput>): CostBasisTxInput {
  return {
    hash: "0xtest",
    chainId: 4663,
    timestamp: new Date("2026-07-01T00:00:00Z"),
    category: "NFT_PURCHASE",
    valuePaidRaw: 0n,
    gasCostRaw: 0n,
    nativeSymbol: "ETH",
    tokenIdsIn: [],
    tokenIdsOut: [],
    ...overrides,
  };
}

describe("exact splitting", () => {
  it("splits equally with no wei lost or invented", () => {
    const total = 1_000_000_000_000_000_001n; // deliberately indivisible by 4
    const parts = splitEqually(total, 4);
    expect(parts).toHaveLength(4);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
  });

  it("splits by weights and still sums back to the total", () => {
    const total = 7n * 10n ** 17n;
    const parts = splitByWeights(total, [3, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
    expect(parts[0]).toBeGreaterThan(parts[1] as bigint);
  });

  it("falls back to an equal split when all weights are zero", () => {
    const parts = splitByWeights(300n, [0, 0, 0]);
    expect(parts).toEqual([100n, 100n, 100n]);
  });
});

describe("bulk purchase allocation", () => {
  it("splits a four-NFT purchase equally by default", () => {
    const result = buildCostBasis([
      tx({
        category: "NFT_PURCHASE",
        valuePaidRaw: ETH("4"),
        gasCostRaw: ETH("0.004"),
        tokenIdsIn: ["1", "2", "3", "4"],
      }),
    ]);

    const priceComponents = result.components.filter((c) => c.kind === "PURCHASE_PRICE");
    expect(priceComponents).toHaveLength(4);
    for (const component of priceComponents) {
      expect(component.amountRaw).toBe(ETH("1"));
      expect(component.allocationMethod).toBe("EQUAL");
    }
    // The allocation must be lossless.
    expect(priceComponents.reduce((sum, c) => sum + c.amountRaw, 0n)).toBe(ETH("4"));

    const gasComponents = result.components.filter((c) => c.kind === "GAS");
    expect(gasComponents.reduce((sum, c) => sum + c.amountRaw, 0n)).toBe(ETH("0.004"));
  });

  it("honours a non-equal allocation method", () => {
    const allocation = allocate(ETH("4"), ["1", "2"], {
      method: "BY_RARITY",
      weights: { "1": 3, "2": 1 },
    });
    expect(allocation.get("1")?.amount).toBe(ETH("3"));
    expect(allocation.get("2")?.amount).toBe(ETH("1"));
  });

  it("separates marketplace fees and royalties from the purchase price", () => {
    const result = buildCostBasis([
      tx({
        category: "NFT_PURCHASE",
        valuePaidRaw: ETH("1"),
        tokenIdsIn: ["7"],
        outgoingSplits: [
          { to: "0xmarket", amountRaw: ETH("0.025"), label: "MARKETPLACE_FEE" },
          { to: "0xcreator", amountRaw: ETH("0.05"), label: "CREATOR_ROYALTY" },
        ],
      }),
    ]);

    const price = result.components.find((c) => c.kind === "PURCHASE_PRICE");
    const fee = result.components.find((c) => c.kind === "MARKETPLACE_FEE");
    const royalty = result.components.find((c) => c.kind === "CREATOR_ROYALTY");

    // Fees must not be double-counted inside the purchase price.
    expect(price?.amountRaw).toBe(ETH("0.925"));
    expect(fee?.amountRaw).toBe(ETH("0.025"));
    expect(royalty?.amountRaw).toBe(ETH("0.05"));

    const total = totalCostBasis(result.components, "7");
    expect(total.ETH).toBe(ETH("1"));
  });
});

describe("bridges are not acquisitions", () => {
  it("does not create a purchase price for a bridged-in NFT", () => {
    const result = buildCostBasis([
      tx({
        hash: "0xbuy",
        chainId: 33139,
        nativeSymbol: "APE",
        timestamp: new Date("2026-06-01T00:00:00Z"),
        category: "NFT_PURCHASE",
        valuePaidRaw: ETH("100"),
        tokenIdsIn: ["2732"],
      }),
      tx({
        hash: "0xbridge",
        chainId: 4663,
        timestamp: new Date("2026-06-05T00:00:00Z"),
        category: "BRIDGE_MINEBOY_TO_PITBOY",
        gasCostRaw: ETH("0.001"),
        tokenIdsIn: ["2732"],
      }),
    ]);

    const purchases = result.components.filter((c) => c.kind === "PURCHASE_PRICE");
    expect(purchases).toHaveLength(1);
    expect(purchases[0]?.chainId).toBe(33139);

    const bridgeFees = result.components.filter((c) => c.kind === "BRIDGE_FEE");
    expect(bridgeFees).toHaveLength(1);
    expect(bridgeFees[0]?.amountRaw).toBe(ETH("0.001"));

    // Exactly one asset, not two.
    expect(result.acquiredTokenIds).toEqual(["2732"]);
  });

  it("does not treat a bridge-out as a disposal", () => {
    const result = buildCostBasis([
      tx({
        category: "NFT_PURCHASE",
        valuePaidRaw: ETH("1"),
        tokenIdsIn: ["55"],
      }),
      tx({
        hash: "0xout",
        timestamp: new Date("2026-07-02T00:00:00Z"),
        category: "BRIDGE_PITBOY_TO_MINEBOY",
        gasCostRaw: ETH("0.002"),
        tokenIdsOut: ["55"],
      }),
    ]);

    expect(result.disposedTokenIds).toHaveLength(0);
    expect(result.components.some((c) => c.kind === "BRIDGE_FEE")).toBe(true);
  });

  it("warns when a token first appears as a bridge-in, so cost basis is not silently understated", () => {
    const result = buildCostBasis([
      tx({
        category: "BRIDGE_MINEBOY_TO_PITBOY",
        gasCostRaw: ETH("0.001"),
        tokenIdsIn: ["999"],
      }),
    ]);
    expect(result.bridgedInTokenIds).toEqual(["999"]);
    expect(result.warnings.join(" ")).toMatch(/purchase cost lives on the other chain/i);
  });
});

describe("activation costs", () => {
  const transactions: CostBasisTxInput[] = [
    tx({
      hash: "0xbuy",
      category: "NFT_PURCHASE",
      valuePaidRaw: ETH("2"),
      tokenIdsIn: ["1", "2"],
    }),
    tx({
      hash: "0xactivate",
      timestamp: new Date("2026-07-03T00:00:00Z"),
      category: "SEAT_ACTIVATION",
      valuePaidRaw: ETH("0.2"),
      gasCostRaw: ETH("0.001"),
    }),
  ];

  it("includes activation cost in the total cost basis used for ROI", () => {
    const result = buildCostBasis(transactions, { activatedTokenIds: ["1", "2"] });
    const activation = result.components.filter((c) => c.kind === "ACTIVATION_FEE");
    expect(activation).toHaveLength(2);
    expect(activation.reduce((sum, c) => sum + c.amountRaw, 0n)).toBe(ETH("0.201"));

    const total = totalCostBasis(result.components, "1");
    expect(total.ETH).toBe(ETH("1") + ETH("0.1005"));
  });

  it("classifies activation as SUNK, so it cannot distort the marginal decision", () => {
    const result = buildCostBasis(transactions, { activatedTokenIds: ["1", "2"] });
    const sunk = sunkCostBasis(result.components);
    const total = result.components.reduce((sum, c) => sum + c.amountRaw, 0n);

    // Every cost here is sunk: purchase price plus activation.
    expect(sunk.ETH).toBe(total);

    // And specifically, activation is inside the sunk figure.
    const activationTotal = result.components
      .filter((c) => c.kind === "ACTIVATION_FEE")
      .reduce((sum, c) => sum + c.amountRaw, 0n);
    expect(sunk.ETH).toBeGreaterThanOrEqual(activationTotal);
  });
});

describe("sales", () => {
  it("records a disposal and stops attributing later costs to it", () => {
    const result = buildCostBasis([
      tx({ category: "NFT_PURCHASE", valuePaidRaw: ETH("1"), tokenIdsIn: ["3"] }),
      tx({
        hash: "0xsell",
        timestamp: new Date("2026-07-10T00:00:00Z"),
        category: "NFT_SALE",
        tokenIdsOut: ["3"],
      }),
      tx({
        hash: "0xactivate-after",
        timestamp: new Date("2026-07-11T00:00:00Z"),
        category: "SEAT_ACTIVATION",
        valuePaidRaw: ETH("0.1"),
      }),
    ]);

    expect(result.disposedTokenIds).toEqual(["3"]);
    // The sold NFT must not pick up the later activation cost.
    const activationForSold = result.components.filter(
      (c) => c.tokenId === "3" && c.kind === "ACTIVATION_FEE",
    );
    expect(activationForSold).toHaveLength(0);
  });
});
