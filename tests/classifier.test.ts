import { describe, expect, it } from "vitest";
import { classifyTransaction, emptyContext } from "@/lib/classify/classifier";
import type { ClassifierContext } from "@/lib/classify/classifier";
import type { NormalizedTx, NormalizedTransfer } from "@/lib/ingest/normalize";
import { ZERO_ADDRESS } from "@/lib/config/protocol";

const WALLET = "0xf3f2906e6c18fee22c4aa217889db4dceb0496af";
const SHADOW = "0x1111111111111111111111111111111111111111";
const PITBOYS = "0x2222222222222222222222222222222222222222";
const MINEBOYS = "0x3333333333333333333333333333333333333333";
const DERP = "0x6543b7746ca744c4bb2198191e71f40ff04c41b9";
const CONTROLLER = "0x4444444444444444444444444444444444444444";
const PANEL = "0x5555555555555555555555555555555555555555";
const BRIDGE = "0x6666666666666666666666666666666666666666";
const POOL = "0x7777777777777777777777777777777777777777";
const SELLER = "0x8888888888888888888888888888888888888888";

function ctx(overrides: Partial<ClassifierContext> = {}): ClassifierContext {
  return emptyContext({
    ownedAddresses: new Set([WALLET]),
    mainWallet: WALLET,
    contractPurposes: new Map([
      [PITBOYS, "PITBOYS_NFT"],
      [MINEBOYS, "MINEBOYS_NFT"],
      [DERP, "DERP_TOKEN"],
      [CONTROLLER, "MINING_CONTROLLER"],
      [PANEL, "MINING_PANEL"],
      [BRIDGE, "BRIDGE"],
      [POOL, "DEX_ROUTER"],
    ]),
    derpToken: DERP,
    nftContracts: new Set([PITBOYS, MINEBOYS]),
    knownTokenIds: new Set<string>(),
    ...overrides,
  });
}

function transfer(overrides: Partial<NormalizedTransfer>): NormalizedTransfer {
  return {
    standard: "ERC721",
    tokenAddress: PITBOYS,
    tokenSymbol: null,
    tokenDecimals: null,
    tokenId: "2732",
    fromAddress: SELLER,
    toAddress: WALLET,
    amountRaw: 1n,
    logIndex: 0,
    ...overrides,
  };
}

function tx(overrides: Partial<NormalizedTx>): NormalizedTx {
  return {
    chainId: 4663,
    hash: "0xabc",
    blockNumber: 1n,
    timestamp: new Date("2026-07-01T00:00:00Z"),
    fromAddress: WALLET,
    toAddress: PITBOYS,
    methodId: null,
    methodName: null,
    valueWei: 0n,
    gasUsed: 21000n,
    gasPriceWei: 1n,
    gasCostWei: 21000n,
    gasTokenSymbol: "ETH",
    success: true,
    transfers: [],
    internalTransfers: [],
    logs: [],
    decodedParams: [],
    ...overrides,
  };
}

describe("NFT classification", () => {
  it("calls an inbound NFT with native value paid a purchase", () => {
    const result = classifyTransaction(
      tx({ valueWei: 10n ** 18n, transfers: [transfer({})] }),
      ctx(),
    );
    expect(result.category).toBe("NFT_PURCHASE");
    expect(result.confidence).toBe("HIGH");
    expect(result.signals.some((s) => s.kind === "value-out")).toBe(true);
  });

  it("calls a transfer from the zero address a mint, not a purchase", () => {
    const result = classifyTransaction(
      tx({
        valueWei: 10n ** 17n,
        transfers: [transfer({ fromAddress: ZERO_ADDRESS })],
      }),
      ctx(),
    );
    expect(result.category).toBe("NFT_MINT");
  });

  it("calls an outbound NFT with proceeds a sale", () => {
    const result = classifyTransaction(
      tx({
        transfers: [transfer({ fromAddress: WALLET, toAddress: SELLER })],
        internalTransfers: [{ from: SELLER, to: WALLET, valueWei: 10n ** 18n }],
      }),
      ctx(),
    );
    expect(result.category).toBe("NFT_SALE");
  });

  it("does not call an unpaid inbound NFT a purchase", () => {
    const result = classifyTransaction(tx({ transfers: [transfer({})] }), ctx());
    expect(result.category).toBe("NFT_TRANSFER");
  });
});

describe("bridge classification", () => {
  it("recognises a bridge-in of a token id already owned, and not as a mint", () => {
    const result = classifyTransaction(
      tx({
        toAddress: BRIDGE,
        transfers: [transfer({ fromAddress: ZERO_ADDRESS })],
      }),
      ctx({ knownTokenIds: new Set(["2732"]) }),
    );
    expect(result.category).toBe("BRIDGE_MINEBOY_TO_PITBOY");
    expect(result.confidence).toBe("HIGH");
    expect(result.signals.some((s) => s.kind === "bridge-same-token-id")).toBe(true);
    expect(result.explanation).toMatch(/never as an acquisition/i);
  });

  it("recognises a bridge-in via a registered bridge contract even for a new token id", () => {
    const result = classifyTransaction(
      tx({
        toAddress: BRIDGE,
        transfers: [transfer({ fromAddress: ZERO_ADDRESS, tokenId: "9001" })],
      }),
      ctx(),
    );
    expect(result.category).toBe("BRIDGE_MINEBOY_TO_PITBOY");
  });

  it("recognises a bridge-out and does not call it a sale", () => {
    const result = classifyTransaction(
      tx({
        toAddress: BRIDGE,
        transfers: [transfer({ fromAddress: WALLET, toAddress: ZERO_ADDRESS })],
      }),
      ctx(),
    );
    expect(result.category).toBe("BRIDGE_PITBOY_TO_MINEBOY");
    expect(result.explanation).toMatch(/never as a sale/i);
  });
});

describe("DERP classification", () => {
  const derpTransfer = (overrides: Partial<NormalizedTransfer> = {}): NormalizedTransfer =>
    transfer({
      standard: "ERC20",
      tokenAddress: DERP,
      tokenId: null,
      amountRaw: 1000n * 10n ** 18n,
      fromAddress: ZERO_ADDRESS,
      toAddress: WALLET,
      ...overrides,
    });

  it("calls a mint of DERP to us a print", () => {
    const result = classifyTransaction(
      tx({ toAddress: CONTROLLER, transfers: [derpTransfer()] }),
      ctx(),
    );
    expect(result.category).toBe("DERP_PRINT");
    expect(result.confidence).toBe("HIGH");
  });

  it("calls DERP sent to a DEX a sale", () => {
    const result = classifyTransaction(
      tx({
        toAddress: POOL,
        methodName: "swapExactTokensForETH",
        transfers: [derpTransfer({ fromAddress: WALLET, toAddress: POOL })],
      }),
      ctx(),
    );
    expect(result.category).toBe("DERP_SALE");
  });

  it("calls DERP received from a DEX a purchase", () => {
    const result = classifyTransaction(
      tx({
        toAddress: POOL,
        transfers: [derpTransfer({ fromAddress: POOL, toAddress: WALLET })],
      }),
      ctx(),
    );
    expect(result.category).toBe("DERP_PURCHASE");
  });

  it("ignores DERP flows entirely when the token is not verified", () => {
    const result = classifyTransaction(
      tx({ toAddress: CONTROLLER, methodName: "somethingElse", transfers: [derpTransfer()] }),
      ctx({ derpToken: null }),
    );
    expect(result.category).not.toBe("DERP_PRINT");
  });
});

describe("protocol interactions", () => {
  it("classifies seat activation, and says the cost is separate from mining", () => {
    const result = classifyTransaction(
      tx({ toAddress: PANEL, methodName: "hireSeat", valueWei: 10n ** 17n }),
      ctx(),
    );
    expect(result.category).toBe("SEAT_ACTIVATION");
    expect(result.confidence).toBe("HIGH");
    expect(result.explanation).toMatch(/separate from the per-shift cost/i);
  });

  it("classifies a shift start as a marginal cost", () => {
    const result = classifyTransaction(
      tx({ toAddress: CONTROLLER, methodName: "clockIn" }),
      ctx(),
    );
    expect(result.category).toBe("SHIFT_START");
    expect(result.explanation).toMatch(/marginal cost/i);
  });

  it("classifies an anchor assignment and warns about deactivation", () => {
    const result = classifyTransaction(
      tx({ toAddress: PANEL, methodName: "setAnchor" }),
      ctx(),
    );
    expect(result.category).toBe("ANCHOR_ASSIGNMENT");
    expect(result.explanation).toMatch(/deactivate every paid seat/i);
  });

  it("classifies proof submission", () => {
    const result = classifyTransaction(
      tx({ toAddress: CONTROLLER, methodName: "submitProof" }),
      ctx(),
    );
    expect(result.category).toBe("MINING_PROOF");
  });

  it("keeps confidence at MEDIUM when only the method name agrees", () => {
    const result = classifyTransaction(
      tx({ toAddress: DERP, methodName: "clockIn" }),
      ctx(),
    );
    expect(result.category).toBe("SHIFT_START");
    expect(result.confidence).toBe("MEDIUM");
  });
});

describe("fallbacks and actor separation", () => {
  it("calls a reverted transaction a pure gas expense", () => {
    const result = classifyTransaction(tx({ success: false, toAddress: PANEL }), ctx());
    expect(result.category).toBe("GAS_EXPENSE");
  });

  it("calls a value-free call to an unknown address unrelated", () => {
    const result = classifyTransaction(
      tx({ toAddress: "0x9999999999999999999999999999999999999999", valueWei: 5n }),
      ctx(),
    );
    expect(result.category).toBe("UNRELATED");
  });

  it("flags a StonkPit contract call it cannot explain, rather than guessing", () => {
    const result = classifyTransaction(
      tx({ toAddress: PANEL, methodName: "someOpaqueCall" }),
      ctx(),
    );
    expect(result.category).toBe("UNCLASSIFIED_STONKPIT");
    expect(result.confidence).toBe("LOW");
  });

  it("labels shadow-submitted work as coming from a delegate", () => {
    const result = classifyTransaction(
      tx({ fromAddress: SHADOW, toAddress: CONTROLLER, methodName: "submitProof" }),
      ctx({
        ownedAddresses: new Set([WALLET, SHADOW]),
        shadowAddresses: new Set([SHADOW]),
      }),
    );
    expect(result.category).toBe("MINING_PROOF");
    expect(result.signals.some((s) => s.detail.includes("shadow/delegate"))).toBe(true);
  });

  it("is deterministic — the same input always gives the same output", () => {
    const input = tx({ toAddress: PANEL, methodName: "hireSeat", valueWei: 10n ** 17n });
    const a = classifyTransaction(input, ctx());
    const b = classifyTransaction(input, ctx());
    expect(a.category).toBe(b.category);
    expect(a.confidence).toBe(b.confidence);
    expect(a.signals).toEqual(b.signals);
  });
});
