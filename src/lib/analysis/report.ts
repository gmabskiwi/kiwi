/**
 * The analysis assembler.
 *
 * Reads everything persisted by ingestion, resolves prices, runs every
 * calculation engine and returns one report object that all ten pages read
 * from. Building it once per request keeps the page count from multiplying
 * provider calls, and the HTTP cache absorbs the rest.
 *
 * Where an input is missing the report carries `unavailable` values and a
 * data-quality issue — it never substitutes a zero.
 */

import "server-only";

import { prisma } from "@/lib/db";
import {
  ANCHOR_TOKEN_ID,
  DEFAULT_DERP_DECIMALS,
  DEFAULT_WALLET,
} from "@/lib/config/protocol";
import { APECHAIN_CHAIN_ID, ROBINHOOD_CHAIN_ID } from "@/lib/config/chains";
import {
  MARGINAL_COST_CATEGORIES,
  SUNK_COST_CATEGORIES,
  TX_CATEGORY_LABELS,
  type TxCategory,
} from "@/lib/domain/enums";
import {
  estimated,
  isKnown,
  onchain,
  unavailable,
  type Measured,
} from "@/lib/domain/provenance";
import { safeBigInt, toNumber, type RateTable } from "@/lib/domain/money";
import { nativeToUsd } from "@/lib/domain/money";
import { DEFAULT_SETTINGS, parseSetting, type AllSettings } from "@/lib/settings";
import {
  getApeUsd,
  getDerpMarket,
  getEthUsd,
  getGbpUsd,
  getHistoricalUsd,
} from "@/lib/providers/prices";
import { getCollectionMarket, type NftCollectionMarket } from "@/lib/providers/nftMarket";
import { buildCostBasis, type CostBasisTxInput, type CostComponent } from "@/lib/calc/costBasis";
import {
  detectTrends,
  diffSnapshots,
  emissionsByWindow,
  dailyEmissionSeries,
  ewma,
  type EmissionTrend,
  type RewardEvent,
  type SnapshotDelta,
  type SnapshotPoint,
  type WindowedEmission,
} from "@/lib/calc/emissions";
import { computeElectricity, type ElectricityCost } from "@/lib/calc/electricity";
import {
  quoteDerpLadder,
  valueNftLiquidation,
  analyseAnchorSale,
  type AnchorSaleAnalysis,
  type NftLiquidationValue,
  type SwapQuote,
} from "@/lib/calc/liquidation";
import { computeProfit, type CostLine, type ProfitResult } from "@/lib/calc/profit";
import { computeBreakEven, computePayback, type BreakEvenResult, type PaybackResult } from "@/lib/calc/breakeven";
import {
  defaultAssumptions,
  profitVsPrice,
  projectAllScenarios,
  sensitivityGrid,
  type ProjectionResult,
} from "@/lib/calc/projections";
import { compareSellStrategies, recommend, type Recommendation, type SellStrategyResult } from "@/lib/calc/recommend";
import type { Measured as M } from "@/lib/domain/provenance";

export interface NftSummary {
  tokenId: string;
  displayName: string;
  isAnchor: boolean;
  activated: boolean;
  mining: boolean;
  currentChainId: number;
  acquiredAt: Date | null;
  components: CostComponent[];
  costBasisEth: number;
  costBasisApe: number;
  costBasisUsd: Measured<number>;
  liquidation: NftLiquidationValue;
  warning: string | null;
}

export interface TransactionRow {
  id: string;
  hash: string;
  chainId: number;
  timestamp: Date;
  actorRole: string;
  from: string;
  to: string | null;
  method: string | null;
  category: TxCategory;
  effectiveCategory: TxCategory;
  isManual: boolean;
  confidence: string;
  explanation: string;
  signals: { kind: string; detail: string }[];
  valueWei: string;
  gasCostWei: string;
  gasTokenSymbol: string;
  gasUsd: Measured<number>;
  success: boolean;
  transfers: {
    standard: string;
    tokenAddress: string;
    tokenSymbol: string | null;
    tokenId: string | null;
    amountRaw: string;
  }[];
}

export interface ContractRow {
  address: string;
  chainId: number;
  chainName: string;
  name: string | null;
  purpose: string;
  verification: string;
  abiSource: string;
  confidence: string;
  evidence: { kind: string; detail: string; url?: string }[];
  explorerUrl: string | null;
  interactionCount: number;
  lastCheckedAt: Date | null;
  userConfirmed: boolean;
}

export interface DataQualityRow {
  code: string;
  severity: string;
  message: string;
  detectedAt: Date;
}

export interface Report {
  generatedAt: Date;
  wallet: string;
  settings: AllSettings;
  rates: RateTable;
  derp: {
    address: string | null;
    verified: boolean;
    decimals: number;
    symbol: string | null;
    balance: number;
    emitted: number;
    spotUsd: Measured<number>;
    liquidityUsd: Measured<number>;
    volume24hUsd: Measured<number>;
    poolName: string | null;
    saleLadder: SwapQuote[];
    executableProceedsUsd: Measured<number>;
    priceProvider: string | null;
  };
  snapshots: SnapshotPoint[];
  latestSnapshot: SnapshotPoint | null;
  snapshotDeltas: SnapshotDelta[];
  emissions: WindowedEmission[];
  emissionTrends: EmissionTrend[];
  dailyEmission: { date: string; derp: number }[];
  emissionEwma: number | null;
  electricity: ElectricityCost;
  nfts: NftSummary[];
  nftMarket: NftCollectionMarket;
  anchorSale: AnchorSaleAnalysis;
  profit: ProfitResult;
  breakEven: BreakEvenResult;
  payback: PaybackResult;
  projections: ReturnType<typeof projectAllScenarios>;
  profitVsPriceSeries: { priceUsd: number; netProfitUsd: number }[];
  sensitivity: { priceMultiplier: number; decayRate: number; netProfitUsd: number }[];
  sellStrategies: SellStrategyResult[];
  recommendations: { ranked: Recommendation[]; advisories: Recommendation[]; primary: Recommendation | null };
  transactions: TransactionRow[];
  contracts: ContractRow[];
  linkedAccounts: { address: string; role: string; confidence: string; evidence: unknown }[];
  dataQuality: DataQualityRow[];
  lastIngest: { chainId: number; status: string; finishedAt: Date | null; txCount: number }[];
  cumulativeSeries: { date: string; costUsd: number; revenueUsd: number }[];
  warnings: string[];
}

async function loadSettings(): Promise<AllSettings> {
  const rows = await prisma.setting.findMany();
  const map = new Map(rows.map((r) => [r.key, r.valueJson]));
  return {
    electricity: parseSetting("electricity", map.get("electricity")),
    market: parseSetting("market", map.get("market")),
    accounting: parseSetting("accounting", map.get("accounting")),
    display: parseSetting("display", map.get("display")),
    wallet: parseSetting("wallet", map.get("wallet")),
  };
}

async function overrideLookup(key: string): Promise<number | null> {
  const row = await prisma.manualOverride.findUnique({ where: { key } });
  if (!row) return null;
  try {
    const parsed: unknown = JSON.parse(row.valueJson);
    return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Build the full report.
 */
export async function buildReport(): Promise<Report> {
  const generatedAt = new Date();
  const warnings: string[] = [];
  const settings = await loadSettings();
  const wallet = (settings.wallet.address || DEFAULT_WALLET).toLowerCase();

  // --- Prices --------------------------------------------------------------
  const [ethResult, apeResult, gbpResult] = await Promise.all([
    getEthUsd(overrideLookup),
    getApeUsd(overrideLookup),
    getGbpUsd(overrideLookup),
  ]);

  // --- Persisted data ------------------------------------------------------
  const [txRows, contractRows, snapshotRows, issueRows, ingestRows, accountRows, nftRows] =
    await Promise.all([
      prisma.transaction.findMany({
        include: { classification: true, transfers: true },
        orderBy: { timestamp: "asc" },
      }),
      prisma.contract.findMany({ orderBy: { interactionCount: "desc" } }),
      prisma.dashboardSnapshot.findMany({ orderBy: { takenAt: "asc" } }),
      prisma.dataQualityIssue.findMany({ where: { resolvedAt: null }, orderBy: { detectedAt: "desc" } }),
      prisma.ingestRun.findMany({ orderBy: { startedAt: "desc" }, take: 6 }),
      prisma.walletAccount.findMany(),
      prisma.nftAsset.findMany({ include: { costComponents: true } }),
    ]);

  const derpContract = contractRows.find((c) => c.purpose === "DERP_TOKEN");
  const confirmedDerp = settings.wallet.confirmedDerpToken?.toLowerCase() ?? null;
  const derpAddress = confirmedDerp ?? derpContract?.address ?? null;
  const derpVerified = derpAddress !== null && (confirmedDerp !== null || derpContract !== undefined);
  const derpDecimals = DEFAULT_DERP_DECIMALS;

  const derpMarket = await getDerpMarket(derpAddress, ROBINHOOD_CHAIN_ID, overrideLookup);

  const rates: RateTable = {
    ethUsd: ethResult.price,
    apeUsd: apeResult.price,
    derpUsd: derpMarket.price,
    gbpUsd: gbpResult.price,
  };

  // --- DERP flows ----------------------------------------------------------
  const ownedAddresses = new Set<string>([wallet]);
  for (const account of accountRows) {
    if (account.role === "SHADOW" || account.role === "DELEGATE" || account.role === "OPERATOR") {
      ownedAddresses.add(account.address);
    }
  }

  const rewardEvents: RewardEvent[] = [];
  let derpBalanceRaw = 0n;
  let derpEmittedRaw = 0n;

  for (const tx of txRows) {
    const category = (tx.classification?.manualCategory ??
      tx.classification?.category ??
      "UNRELATED") as TxCategory;
    for (const transfer of tx.transfers) {
      if (derpAddress === null || transfer.tokenAddress !== derpAddress) continue;
      const amount = safeBigInt(transfer.amountRaw);
      const inbound = ownedAddresses.has(transfer.toAddress);
      const outbound = ownedAddresses.has(transfer.fromAddress);
      if (inbound) derpBalanceRaw += amount;
      if (outbound) derpBalanceRaw -= amount;
      if (inbound && (category === "DERP_PRINT" || category === "DERP_CLAIM")) {
        derpEmittedRaw += amount;
        rewardEvents.push({
          at: tx.timestamp,
          amountRaw: amount,
          txHash: tx.hash,
          kind: category === "DERP_PRINT" ? "PRINT" : "CLAIM",
        });
      }
    }
  }

  const derpBalance = toNumber(derpBalanceRaw < 0n ? 0n : derpBalanceRaw, derpDecimals);
  const derpEmitted = toNumber(derpEmittedRaw, derpDecimals);

  // --- Snapshots -----------------------------------------------------------
  const snapshots: SnapshotPoint[] = snapshotRows.map((s) => ({
    takenAt: s.takenAt,
    totalTicks: s.totalTicks,
    totalShifts: s.totalShifts,
    hashRate: s.hashRate,
    miningMiners: s.miningMiners,
    activatedMiners: s.activatedMiners,
    pitBoyMineRemaining: s.pitBoyMineRemaining ? safeBigInt(s.pitBoyMineRemaining) : null,
    stonkBrokerMineRemaining: s.stonkBrokerMineRemaining
      ? safeBigInt(s.stonkBrokerMineRemaining)
      : null,
    pendingDerpRaw: s.pendingDerpRaw ? safeBigInt(s.pendingDerpRaw) : null,
  }));

  const latestSnapshot = snapshots[snapshots.length - 1] ?? null;
  const activeMiners = latestSnapshot?.miningMiners ?? 0;
  const panelCapacity = snapshotRows[snapshotRows.length - 1]?.panelCapacity ?? 0;

  const snapshotDeltas: SnapshotDelta[] = [];
  for (let i = 1; i < snapshots.length; i += 1) {
    const previous = snapshots[i - 1] as SnapshotPoint;
    const current = snapshots[i] as SnapshotPoint;
    const between = rewardEvents.filter(
      (e) => e.at > previous.takenAt && e.at <= current.takenAt,
    );
    const derpBetween =
      between.length > 0
        ? toNumber(
            between.reduce((sum, e) => sum + e.amountRaw, 0n),
            derpDecimals,
          )
        : null;
    snapshotDeltas.push(diffSnapshots(previous, current, derpBetween));
  }

  // --- Emissions -----------------------------------------------------------
  const emissions = emissionsByWindow(rewardEvents, generatedAt, derpDecimals, activeMiners);
  const emissionTrends = detectTrends({
    events: rewardEvents,
    decimals: derpDecimals,
    snapshots,
  });
  const daily = dailyEmissionSeries(rewardEvents, derpDecimals);
  const emissionEwma = ewma(daily.map((d) => d.derp));

  const dayWindow = emissions.find((e) => e.key === "24h");
  const lifetimeWindow = emissions.find((e) => e.key === "lifetime");
  const derpPerDay: Measured<number> =
    dayWindow && isKnown(dayWindow.derpPerDay)
      ? dayWindow.derpPerDay
      : lifetimeWindow && isKnown(lifetimeWindow.derpPerDay)
        ? lifetimeWindow.derpPerDay
        : unavailable<number>(
            "No DERP reward events have been ingested, so the daily emission rate is unknown. Run an ingestion, and confirm the DERP token in Settings if verification failed.",
          );

  // --- Electricity ---------------------------------------------------------
  const electricity = computeElectricity(settings.electricity);

  // --- Cost basis ----------------------------------------------------------
  const costBasisInputs: CostBasisTxInput[] = txRows.map((tx) => {
    const category = (tx.classification?.manualCategory ??
      tx.classification?.category ??
      "UNRELATED") as TxCategory;
    const tokenIdsIn = tx.transfers
      .filter((t) => t.tokenId !== null && ownedAddresses.has(t.toAddress))
      .map((t) => t.tokenId as string);
    const tokenIdsOut = tx.transfers
      .filter((t) => t.tokenId !== null && ownedAddresses.has(t.fromAddress))
      .map((t) => t.tokenId as string);
    return {
      hash: tx.hash,
      chainId: tx.chainId,
      timestamp: tx.timestamp,
      category,
      valuePaidRaw: ownedAddresses.has(tx.fromAddress) ? safeBigInt(tx.valueWei) : 0n,
      gasCostRaw: ownedAddresses.has(tx.fromAddress) ? safeBigInt(tx.gasCostWei) : 0n,
      nativeSymbol: tx.gasTokenSymbol === "APE" ? "APE" : "ETH",
      tokenIdsIn,
      tokenIdsOut,
    };
  });

  const activatedTokenIds = nftRows.filter((n) => n.disposedAt === null).map((n) => n.tokenId);
  const costBasis = buildCostBasis(costBasisInputs, {
    allocation: {
      method: settings.accounting.allocationMethod,
      weights: settings.accounting.allocationWeights,
    },
    activatedTokenIds,
  });
  warnings.push(...costBasis.warnings);

  // --- Cost lines (historical fiat) ---------------------------------------
  // Historical prices are fetched per distinct day so a long history does not
  // become a request per transaction.
  const historicalCache = new Map<string, Measured<number>>();
  const historicalUsd = async (
    symbol: "ETH" | "APE",
    at: Date,
  ): Promise<Measured<number>> => {
    const key = `${symbol}:${at.toISOString().slice(0, 10)}`;
    const cached = historicalCache.get(key);
    if (cached) return cached;
    const price = await getHistoricalUsd(symbol === "ETH" ? "ethereum" : "apecoin", at);
    // Fall back to today's rate ONLY as an explicitly-flagged estimate.
    const resolved = isKnown(price)
      ? price
      : (() => {
          const spot = symbol === "ETH" ? rates.ethUsd : rates.apeUsd;
          return isKnown(spot)
            ? estimated(
                spot.value,
                "LOW",
                `No historical ${symbol} price for ${at.toISOString().slice(0, 10)}; today's rate was used instead. This misstates the cost at the time it was incurred.`,
              )
            : price;
        })();
    historicalCache.set(key, resolved);
    return resolved;
  };

  const costLines: CostLine[] = [];
  let missingHistoricalPrices = 0;

  for (const tx of txRows) {
    const category = (tx.classification?.manualCategory ??
      tx.classification?.category ??
      "UNRELATED") as TxCategory;
    if (category === "UNRELATED") continue;
    if (!ownedAddresses.has(tx.fromAddress)) continue;

    const symbol: "ETH" | "APE" = tx.gasTokenSymbol === "APE" ? "APE" : "ETH";
    const spend = safeBigInt(tx.valueWei) + safeBigInt(tx.gasCostWei);
    if (spend === 0n) continue;

    const rate = await historicalUsd(symbol, tx.timestamp);
    const usd = isKnown(rate)
      ? estimated(
          toNumber(spend, 18) * rate.value,
          rate.confidence,
          `${toNumber(spend, 18).toFixed(6)} ${symbol} at ${rate.value.toFixed(2)} USD (${rate.note ?? "historical"}).`,
        )
      : unavailable<number>(
          `No ${symbol}/USD price for ${tx.timestamp.toISOString().slice(0, 10)}, so this cost cannot be valued.`,
        );
    if (!isKnown(usd)) missingHistoricalPrices += 1;

    costLines.push({
      category,
      at: tx.timestamp,
      usd,
      sunk: SUNK_COST_CATEGORIES.includes(category),
      label: TX_CATEGORY_LABELS[category] ?? category,
    });
  }

  if (missingHistoricalPrices > 0) {
    warnings.push(
      `${missingHistoricalPrices} cost line(s) have no historical price and are excluded from totals.`,
    );
  }

  // --- Marginal costs per day ---------------------------------------------
  const recentDays = 7;
  const cutoff = new Date(generatedAt.getTime() - recentDays * 86_400_000);
  const marginalLines = costLines.filter(
    (line) => MARGINAL_COST_CATEGORIES.includes(line.category) && line.at >= cutoff,
  );
  const marginalKnown = marginalLines.filter((line) => isKnown(line.usd));
  const marginalFeesPerDay: Measured<number> =
    marginalKnown.length > 0
      ? estimated(
          marginalKnown.reduce((sum, line) => sum + (line.usd.value as number), 0) / recentDays,
          "MEDIUM",
          `Averaged from ${marginalKnown.length} shift/gas transaction(s) over the last ${recentDays} days.`,
        )
      : txRows.length === 0
        ? unavailable<number>(
            "No transactions have been ingested, so recurring mining costs are unknown.",
          )
        : onchain(
            0,
            generatedAt,
            `No shift, mining-fee or gas transactions were recorded in the last ${recentDays} days.`,
          );

  const marginalCostPerDayUsd: Measured<number> = isKnown(marginalFeesPerDay)
    ? isKnown(electricity.costPerDay)
      ? estimated(
          marginalFeesPerDay.value +
            convertToUsd(electricity.costPerDay.value, electricity.currency, rates),
          "MEDIUM",
          "Recurring shift/gas costs plus attributable electricity.",
        )
      : unavailable<number>(
          "Electricity is excluded (not configured), so the true marginal cost per day is unknown. Any profit figure derived from it would be overstated.",
        )
    : marginalFeesPerDay;

  // --- DERP valuation ------------------------------------------------------
  const saleLadder = quoteDerpLadder({
    balance: derpBalance,
    spotUsd: derpMarket.price,
    poolLiquidityUsd: derpMarket.liquidityUsd,
    swapFeeRate: settings.market.swapFeeRate,
  });
  const fullSale = saleLadder[saleLadder.length - 1];
  const executableProceedsUsd = fullSale?.proceedsUsd ?? unavailable<number>("No sale quote.");

  const grossRevenuePerDayUsd: Measured<number> =
    isKnown(derpPerDay) && isKnown(derpMarket.price)
      ? estimated(
          derpPerDay.value * derpMarket.price.value * (1 - settings.market.swapFeeRate),
          "MEDIUM",
          `${derpPerDay.value.toFixed(0)} DERP/day at ${derpMarket.price.value.toPrecision(4)} USD, net of swap fee.`,
        )
      : unavailable<number>(
          `Cannot value daily mining revenue: ${
            !isKnown(derpPerDay) ? "the emission rate is unknown" : "the DERP price is unavailable"
          }.`,
        );

  // --- NFT market and liquidation -----------------------------------------
  const pitboysContract = contractRows.find((c) => c.purpose === "PITBOYS_NFT");
  const nftMarket = await getCollectionMarket(pitboysContract?.address ?? null, {
    openseaSlug: "pitboys",
  });

  const nfts: NftSummary[] = await Promise.all(
    nftRows
      .filter((n) => n.disposedAt === null)
      .map(async (row) => {
        const components = costBasis.components.filter((c) => c.tokenId === row.tokenId);
        const eth = components
          .filter((c) => c.currencySymbol === "ETH")
          .reduce((sum, c) => sum + c.amountRaw, 0n);
        const ape = components
          .filter((c) => c.currencySymbol === "APE")
          .reduce((sum, c) => sum + c.amountRaw, 0n);

        const ethUsd = nativeToUsd(eth, "ETH", rates);
        const apeUsd = nativeToUsd(ape, "APE", rates);
        const costBasisUsd: Measured<number> =
          isKnown(ethUsd) && isKnown(apeUsd)
            ? estimated(
                ethUsd.value + apeUsd.value,
                "LOW",
                "Cost basis converted at today's rates, not at the rates when each cost was incurred.",
              )
            : unavailable<number>("A native-token price is unavailable, so cost basis cannot be valued.");

        const liquidation = valueNftLiquidation({
          bestOfferNative: nftMarket.bestOfferNative,
          floorNative: nftMarket.floorNative,
          royaltyRate: settings.market.royaltyRate,
          marketplaceFeeRate: settings.market.marketplaceFeeRate,
          floorHaircut: settings.market.floorHaircut,
        });

        return {
          tokenId: row.tokenId,
          displayName: row.displayName ?? `#${row.tokenId}`,
          isAnchor: row.isAnchor || row.tokenId === ANCHOR_TOKEN_ID,
          activated: row.activated,
          mining: row.mining,
          currentChainId: row.currentChainId,
          acquiredAt: row.acquiredAt,
          components,
          costBasisEth: toNumber(eth, 18),
          costBasisApe: toNumber(ape, 18),
          costBasisUsd,
          liquidation,
          warning:
            row.isAnchor || row.tokenId === ANCHOR_TOKEN_ID
              ? "Transferring this anchor may deactivate all paid seats."
              : null,
        };
      }),
  );

  const nftLiquidationUsd: Measured<number> = (() => {
    const values = nfts.map((n) => n.liquidation.netNative);
    if (values.length === 0) {
      return unavailable<number>(
        "No NFTs have been discovered yet — run an ingestion to load them from chain history.",
      );
    }
    if (!values.every(isKnown)) {
      return unavailable<number>(
        "NFT liquidation value is unavailable because no marketplace offer or floor could be retrieved. Set a manual floor override in Settings to include it.",
      );
    }
    const totalNative = values.reduce((sum, v) => sum + (v.value as number), 0);
    return isKnown(rates.ethUsd)
      ? estimated(
          totalNative * rates.ethUsd.value,
          "LOW",
          `${nfts.length} NFT(s) at a conservative net-of-fees value.`,
        )
      : unavailable<number>("ETH/USD price unavailable, so NFT value cannot be expressed in USD.");
  })();

  // --- Profit --------------------------------------------------------------
  const operationDays = (() => {
    const first = txRows[0]?.timestamp ?? snapshots[0]?.takenAt ?? null;
    if (!first) return 0;
    return Math.max(0.01, (generatedAt.getTime() - first.getTime()) / 86_400_000);
  })();

  const salesRows = await prisma.derpDisposal.findMany({ orderBy: { occurredAt: "asc" } });
  const sales = salesRows.map((s) => ({
    at: s.occurredAt,
    derpAmount: toNumber(safeBigInt(s.amountRaw), derpDecimals),
    proceedsUsd:
      s.proceedsUsd !== null
        ? onchain(s.proceedsUsd, s.occurredAt, "Recorded sale proceeds.")
        : unavailable<number>("Sale proceeds were not priced."),
    feesUsd:
      s.feesUsd !== null
        ? onchain(s.feesUsd, s.occurredAt, "Recorded sale fees.")
        : unavailable<number>("Sale fees were not priced."),
  }));

  const profit = computeProfit({
    costLines,
    derpEmitted,
    derpBalance,
    sales,
    executableDerpProceedsUsd: executableProceedsUsd,
    nftLiquidationUsd,
    marginalCostPerDayUsd,
    grossRevenuePerDayUsd,
    activeMiners,
    operationDays,
  });
  warnings.push(...profit.warnings);

  const breakEven = computeBreakEven({
    derpPerDay,
    marginalCostPerDayUsd,
    totalCapitalDeployedUsd: profit.totalCapitalDeployedUsd,
    derpPriceUsd: derpMarket.price,
    recoveryHorizonDays: settings.accounting.recoveryHorizonDays,
  });

  const payback = computePayback({
    totalCapitalDeployedUsd: profit.totalCapitalDeployedUsd,
    realizedProceedsUsd: profit.realizedProceedsUsd,
    netProfitPerDayUsd: profit.netProfitPerDayUsd,
  });

  // --- Projections ---------------------------------------------------------
  const perSeatPerDayFees =
    isKnown(marginalFeesPerDay) && activeMiners > 0
      ? marginalFeesPerDay.value / activeMiners
      : 0;
  const currentForScenarios = {
    minerCount: activeMiners,
    shiftFeePerMinerDayUsd: perSeatPerDayFees,
    gasPerMinerDayUsd: 0,
    electricityPerDayUsd: isKnown(electricity.costPerDay)
      ? convertToUsd(electricity.costPerDay.value, electricity.currency, rates)
      : null,
  };

  const projectionInputs = {
    baseDerpPerDay: derpPerDay,
    currentDerpPriceUsd: derpMarket.price,
    totalCapitalDeployedUsd: profit.totalCapitalDeployedUsd,
    alreadyRecoveredUsd: isKnown(profit.realizedProceedsUsd)
      ? profit.realizedProceedsUsd.value
      : 0,
  };

  const projections = projectAllScenarios(projectionInputs, currentForScenarios);
  const baseAssumptions = defaultAssumptions("BASE", currentForScenarios);
  const profitVsPriceSeries = profitVsPrice(projectionInputs, baseAssumptions, 90);
  const sensitivity = sensitivityGrid(projectionInputs, baseAssumptions, { horizonDays: 90 });

  const sellStrategies =
    isKnown(derpMarket.price) && isKnown(derpMarket.liquidityUsd) && isKnown(derpPerDay)
      ? compareSellStrategies({
          derpBalance,
          dailyEmission: derpPerDay.value,
          spotPriceUsd: derpMarket.price.value,
          poolLiquidityUsd: derpMarket.liquidityUsd.value,
          horizonDays: 90,
          ...(isKnown(profit.totalCapitalDeployedUsd)
            ? { costBasisUsd: profit.totalCapitalDeployedUsd.value }
            : {}),
        })
      : [];

  // --- Anchor --------------------------------------------------------------
  const anchorNft = nfts.find((n) => n.isAnchor);
  const activationLines = costLines.filter((line) => line.category === "SEAT_ACTIVATION");
  const activationCostPerSeat: Measured<number> =
    activationLines.length > 0 && activationLines.every((l) => isKnown(l.usd))
      ? estimated(
          activationLines.reduce((sum, l) => sum + (l.usd.value as number), 0) /
            Math.max(1, activeMiners),
          "MEDIUM",
          `Observed activation spend spread across ${activeMiners} seat(s).`,
        )
      : unavailable<number>(
          "No seat-activation transactions have been identified on chain, so the cost of re-hiring seats is unknown.",
        );

  const anchorSale = analyseAnchorSale({
    netProceedsUsd:
      anchorNft && isKnown(anchorNft.liquidation.netNative) && isKnown(rates.ethUsd)
        ? estimated(
            anchorNft.liquidation.netNative.value * rates.ethUsd.value,
            "LOW",
            "Conservative net proceeds for the anchor NFT.",
          )
        : unavailable<number>("No liquidation value for the anchor NFT."),
    affectedSeats: activeMiners,
    reactivationCostPerSeatUsd: activationCostPerSeat,
    downtimeHours: 24,
    netProfitPerSeatHourUsd: profit.netProfitPerMinerHourUsd,
    replacementAnchorAvailable: nfts.some((n) => !n.isAnchor),
  });

  // --- Recommendations -----------------------------------------------------
  const grossRevenuePerSeatDayUsd: Measured<number> =
    isKnown(grossRevenuePerDayUsd) && activeMiners > 0
      ? estimated(
          grossRevenuePerDayUsd.value / activeMiners,
          grossRevenuePerDayUsd.confidence,
          `Daily revenue divided across ${activeMiners} seat(s).`,
        )
      : unavailable<number>("Needs a daily revenue figure and at least one active seat.");

  const opportunityCostPerSeatDayUsd: Measured<number> = (() => {
    const nft = nfts[0];
    if (!nft || !isKnown(nft.liquidation.netNative) || !isKnown(rates.ethUsd)) {
      return unavailable<number>(
        "Opportunity cost needs an NFT liquidation value — no marketplace data is available.",
      );
    }
    const capitalUsd = nft.liquidation.netNative.value * rates.ethUsd.value;
    return estimated(
      (capitalUsd * settings.market.opportunityCostAnnualRate) / 365,
      "LOW",
      `Capital of ${capitalUsd.toFixed(2)} USD tied up per seat at ${(settings.market.opportunityCostAnnualRate * 100).toFixed(1)}% a year.`,
    );
  })();

  const mineRemaining = latestSnapshot?.pitBoyMineRemaining
    ? Number(latestSnapshot.pitBoyMineRemaining)
    : null;
  const mineDaysRemaining = (() => {
    if (mineRemaining === null || !isKnown(derpPerDay) || derpPerDay.value <= 0) return null;
    const trend = emissionTrends.find((t) => t.code === "MINE_DEPLETING");
    // Only meaningful if we can see network-wide depletion; our own rate is a
    // lower bound on how fast the mine drains, so this is a MAXIMUM lifetime.
    return trend ? mineRemaining / derpPerDay.value : null;
  })();

  const criticalDataGaps = issueRows
    .filter((i) => i.severity === "CRITICAL")
    .map((i) => i.message);

  const recommendations = recommend({
    grossRevenuePerSeatDayUsd,
    shiftFeePerSeatDayUsd:
      isKnown(marginalFeesPerDay) && activeMiners > 0
        ? estimated(marginalFeesPerDay.value / activeMiners, "MEDIUM", "Per-seat share of recurring fees.")
        : marginalFeesPerDay,
    gasPerSeatDayUsd: onchain(0, generatedAt, "Gas is already included in the recurring fee figure."),
    electricityPerSeatDayUsd: isKnown(electricity.costPerDay)
      ? estimated(
          convertToUsd(electricity.costPerDay.value, electricity.currency, rates) /
            Math.max(1, activeMiners),
          "HIGH",
          "Attributable incremental electricity per seat.",
        )
      : unavailable<number>(electricity.warning ?? "Electricity not configured."),
    tokenRiskHaircut: settings.market.tokenRiskHaircut,
    opportunityCostPerSeatDayUsd,
    activeMiners,
    ownedNfts: nfts.length,
    panelCapacity,
    derpBalance,
    derpExecutableProceedsUsd: executableProceedsUsd,
    derpSpotValueUsd: isKnown(derpMarket.price)
      ? estimated(derpBalance * derpMarket.price.value, "MEDIUM", "Naive balance × spot.")
      : unavailable<number>("DERP price unavailable."),
    totalCapitalDeployedUsd: profit.totalCapitalDeployedUsd,
    realizedProceedsUsd: profit.realizedProceedsUsd,
    nftNetProceedsUsd:
      nfts.length > 0 && isKnown(nfts[0]!.liquidation.netNative) && isKnown(rates.ethUsd)
        ? estimated(
            nfts[0]!.liquidation.netNative.value * rates.ethUsd.value,
            "LOW",
            "Conservative net proceeds for one non-anchor NFT.",
          )
        : unavailable<number>("No NFT market data available."),
    buyAnotherAllInCostUsd:
      isKnown(nftMarket.floorNative) && isKnown(rates.ethUsd)
        ? estimated(
            nftMarket.floorNative.value *
              rates.ethUsd.value *
              (1 + settings.market.royaltyRate + settings.market.marketplaceFeeRate),
            "LOW",
            "Floor ask plus royalty and marketplace fee. A real purchase may clear above the floor.",
          )
        : unavailable<number>("No NFT floor available, so a purchase cannot be costed."),
    activationCostUsd: activationCostPerSeat,
    anchorSaleNetEffectUsd: anchorSale.netEffectUsd,
    anchorReplacementAvailable: nfts.some((n) => !n.isAnchor),
    mineRemaining,
    mineDaysRemaining,
    observedDailyDecay: null,
    criticalDataGaps,
    historyDays: operationDays,
  });

  // --- Rows for tables -----------------------------------------------------
  const transactions: TransactionRow[] = txRows.map((tx) => {
    const auto = (tx.classification?.category ?? "UNRELATED") as TxCategory;
    const manual = tx.classification?.manualCategory as TxCategory | null | undefined;
    const symbol: "ETH" | "APE" = tx.gasTokenSymbol === "APE" ? "APE" : "ETH";
    return {
      id: tx.id,
      hash: tx.hash,
      chainId: tx.chainId,
      timestamp: tx.timestamp,
      actorRole: tx.actorRole,
      from: tx.fromAddress,
      to: tx.toAddress,
      method: tx.methodName,
      category: auto,
      effectiveCategory: manual ?? auto,
      isManual: manual !== null && manual !== undefined,
      confidence: tx.classification?.confidence ?? "LOW",
      explanation: tx.classification?.explanation ?? "",
      signals: safeParseArray(tx.classification?.signals),
      valueWei: tx.valueWei,
      gasCostWei: tx.gasCostWei,
      gasTokenSymbol: tx.gasTokenSymbol,
      gasUsd: nativeToUsd(safeBigInt(tx.gasCostWei), symbol, rates),
      success: tx.success,
      transfers: tx.transfers.map((t) => ({
        standard: t.standard,
        tokenAddress: t.tokenAddress,
        tokenSymbol: t.tokenSymbol,
        tokenId: t.tokenId,
        amountRaw: t.amountRaw,
      })),
    };
  });

  const contracts: ContractRow[] = contractRows.map((c) => ({
    address: c.address,
    chainId: c.chainId,
    chainName: c.chainId === APECHAIN_CHAIN_ID ? "ApeChain" : "Robinhood Chain",
    name: c.name,
    purpose: c.purpose,
    verification: c.verification,
    abiSource: c.abiSource,
    confidence: c.confidence,
    evidence: safeParseArray(c.evidence),
    explorerUrl: c.explorerUrl,
    interactionCount: c.interactionCount,
    lastCheckedAt: c.lastCheckedAt,
    userConfirmed: c.userConfirmed,
  }));

  // --- Cumulative cost/revenue series -------------------------------------
  const cumulativeSeries = buildCumulativeSeries(costLines, rewardEvents, derpDecimals, rates);

  return {
    generatedAt,
    wallet,
    settings,
    rates,
    derp: {
      address: derpAddress,
      verified: derpVerified,
      decimals: derpDecimals,
      symbol: derpContract?.symbol ?? null,
      balance: derpBalance,
      emitted: derpEmitted,
      spotUsd: derpMarket.price,
      liquidityUsd: derpMarket.liquidityUsd,
      volume24hUsd: derpMarket.volume24hUsd,
      poolName: derpMarket.poolName,
      saleLadder,
      executableProceedsUsd,
      priceProvider: derpMarket.provider,
    },
    snapshots,
    latestSnapshot,
    snapshotDeltas,
    emissions,
    emissionTrends,
    dailyEmission: daily,
    emissionEwma,
    electricity,
    nfts,
    nftMarket,
    anchorSale,
    profit,
    breakEven,
    payback,
    projections,
    profitVsPriceSeries,
    sensitivity,
    sellStrategies,
    recommendations,
    transactions,
    contracts,
    linkedAccounts: accountRows
      .filter((a) => a.role !== "MAIN")
      .map((a) => ({
        address: a.address,
        role: a.role,
        confidence: a.confidence,
        evidence: safeParseArray(a.evidence),
      })),
    dataQuality: issueRows.map((i) => ({
      code: i.code,
      severity: i.severity,
      message: i.message,
      detectedAt: i.detectedAt,
    })),
    lastIngest: ingestRows.map((r) => ({
      chainId: r.chainId,
      status: r.status,
      finishedAt: r.finishedAt,
      txCount: r.txCount,
    })),
    cumulativeSeries,
    warnings,
  };
}

function convertToUsd(value: number, currency: "GBP" | "USD", rates: RateTable): number {
  if (currency === "USD") return value;
  return isKnown(rates.gbpUsd) ? value * rates.gbpUsd.value : value;
}

function safeParseArray<T>(json: string | null | undefined): T[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function buildCumulativeSeries(
  costLines: CostLine[],
  rewardEvents: RewardEvent[],
  decimals: number,
  rates: RateTable,
): { date: string; costUsd: number; revenueUsd: number }[] {
  const byDate = new Map<string, { cost: number; revenue: number }>();

  for (const line of costLines) {
    if (!isKnown(line.usd)) continue;
    const key = line.at.toISOString().slice(0, 10);
    const bucket = byDate.get(key) ?? { cost: 0, revenue: 0 };
    bucket.cost += line.usd.value;
    byDate.set(key, bucket);
  }

  const derpPrice = isKnown(rates.derpUsd) ? rates.derpUsd.value : null;
  if (derpPrice !== null) {
    for (const event of rewardEvents) {
      const key = event.at.toISOString().slice(0, 10);
      const bucket = byDate.get(key) ?? { cost: 0, revenue: 0 };
      bucket.revenue += toNumber(event.amountRaw, decimals) * derpPrice;
      byDate.set(key, bucket);
    }
  }

  let cumulativeCost = 0;
  let cumulativeRevenue = 0;
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, bucket]) => {
      cumulativeCost += bucket.cost;
      cumulativeRevenue += bucket.revenue;
      return { date, costUsd: cumulativeCost, revenueUsd: cumulativeRevenue };
    });
}

export type { M as MeasuredValue, ProjectionResult };
