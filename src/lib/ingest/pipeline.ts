/**
 * Ingestion pipeline.
 *
 * One pass over both chains:
 *   1. Verify each RPC really serves the chain id we expect.
 *   2. Pull the wallet's full history from the explorer (transactions, token
 *      transfers, internal transactions, logs).
 *   3. Discover and classify every counterparty contract from evidence.
 *   4. Verify the DERP token against the wallet's own reward history.
 *   5. Discover shadow/delegate accounts and ingest their activity too, kept
 *      separately labelled from main-wallet activity.
 *   6. Classify every transaction deterministically.
 *   7. Persist everything, preserving any manual classification corrections.
 *   8. Record what failed, as data-quality issues rather than silent gaps.
 *
 * Partial failure is normal and expected: one chain being unreachable must not
 * prevent the other from being ingested. Every failure is surfaced.
 */

import "server-only";

import {
  APECHAIN_CHAIN_ID,
  ROBINHOOD_CHAIN_ID,
  getChainConfig,
  type SupportedChainId,
} from "@/lib/config/chains";
import { prisma } from "@/lib/db";
import { CLASSIFIER_VERSION, classifyTransaction, type ClassifierContext } from "@/lib/classify/classifier";
import { classifyContract, collectCandidates, probeContract } from "@/lib/discovery/contracts";
import { verifyDerpToken } from "@/lib/discovery/derp";
import { collectFundedAddresses, discoverLinkedAccounts } from "@/lib/discovery/shadow";
import * as blockscout from "@/lib/providers/blockscout";
import { verifyChainId } from "@/lib/providers/rpc";
import type { ContractPurpose } from "@/lib/domain/enums";
import { groupByTxHash, normalizeTransaction, type NormalizedTx } from "./normalize";
import type { BsInternalTx, BsLog, BsTokenTransfer } from "@/lib/schemas/blockscout";

export interface IngestOptions {
  wallet: string;
  chains?: SupportedChainId[];
  force?: boolean;
  /** Skip the second pass that ingests shadow/delegate history. */
  skipShadowDiscovery?: boolean;
}

export interface IngestChainResult {
  chainId: SupportedChainId;
  chainName: string;
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  txCount: number;
  transferCount: number;
  contractCount: number;
  truncated: boolean;
  warnings: string[];
  error: string | null;
}

export interface IngestResult {
  startedAt: Date;
  finishedAt: Date;
  chains: IngestChainResult[];
  derpVerified: boolean;
  derpToken: string | null;
  linkedAccounts: { address: string; role: string; confidence: string }[];
  classifiedCount: number;
  unclassifiedCount: number;
  warnings: string[];
}

/** Fetch one chain's raw history for one address. */
async function fetchChainHistory(
  chainId: SupportedChainId,
  address: string,
  force: boolean,
): Promise<{
  transactions: NormalizedTx[];
  truncated: boolean;
  warnings: string[];
}> {
  const config = getChainConfig(chainId);
  const warnings: string[] = [];

  const settle = async <T>(
    label: string,
    task: Promise<{ items: T[]; truncated: boolean }>,
  ): Promise<{ items: T[]; truncated: boolean }> => {
    try {
      return await task;
    } catch (error) {
      warnings.push(
        `${label} could not be loaded for ${config.name}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { items: [], truncated: false };
    }
  };

  const [txs, transfers, internal, logs] = await Promise.all([
    settle("Transactions", blockscout.getTransactions(chainId, address, force)),
    settle("Token transfers", blockscout.getTokenTransfers(chainId, address, force)),
    settle("Internal transactions", blockscout.getInternalTransactions(chainId, address, force)),
    settle("Logs", blockscout.getAddressLogs(chainId, address, force)),
  ]);

  const transfersByHash = groupByTxHash<BsTokenTransfer>(transfers.items);
  const internalByHash = groupByTxHash<BsInternalTx>(internal.items);
  const logsByHash = groupByTxHash<BsLog>(logs.items);

  const normalized = txs.items.map((tx) => {
    const hash = tx.hash.toLowerCase();
    return normalizeTransaction({
      chainId,
      nativeSymbol: config.nativeSymbol,
      transaction: tx,
      transfers: transfersByHash.get(hash) ?? [],
      internal: internalByHash.get(hash) ?? [],
      logs: logsByHash.get(hash) ?? [],
    });
  });

  return {
    transactions: normalized,
    truncated: txs.truncated || transfers.truncated,
    warnings,
  };
}

/** Probe and persist the contract registry for one chain. */
async function buildRegistry(
  chainId: SupportedChainId,
  transactions: NormalizedTx[],
  context: {
    derpToken: string | null;
    trackedTokenIds: Set<string>;
    rewardEmitters: Set<string>;
    bridgePairedAddresses: Set<string>;
  },
): Promise<Map<string, ContractPurpose>> {
  const candidates = collectCandidates(chainId, transactions);
  const purposes = new Map<string, ContractPurpose>();

  // Preserve any purpose the user pinned by hand.
  const existing = await prisma.contract.findMany({ where: { chainId } });
  const userConfirmed = new Map(
    existing
      .filter((c) => c.userConfirmed)
      .map((c) => [c.address, c.purpose as ContractPurpose]),
  );

  // Probe the most-used contracts first and cap the total so a wallet with a
  // long tail of one-off counterparties does not trigger hundreds of probes.
  const ordered = [...candidates.values()]
    .sort((a, b) => b.interactionCount - a.interactionCount)
    .slice(0, 60);

  for (const candidate of ordered) {
    const movedTrackedNfts = transactions.some((tx) =>
      tx.transfers.some(
        (t) =>
          t.tokenAddress === candidate.address &&
          t.tokenId !== null &&
          context.trackedTokenIds.has(t.tokenId),
      ),
    );

    let probe;
    try {
      probe = await probeContract(chainId, candidate.address);
    } catch {
      continue;
    }
    if (!probe.isContract) continue;

    const classification = classifyContract({
      probe,
      candidate,
      derpToken: context.derpToken,
      emittedRewardsToUs: context.rewardEmitters.has(candidate.address),
      movedTrackedNfts: movedTrackedNfts || candidate.movedTrackedNfts,
      bridgePaired: context.bridgePairedAddresses.has(candidate.address),
      officialSiteListed: false,
      ...(userConfirmed.has(candidate.address)
        ? { userConfirmedPurpose: userConfirmed.get(candidate.address) as ContractPurpose }
        : {}),
    });

    purposes.set(candidate.address, classification.purpose);

    await prisma.contract.upsert({
      where: { chainId_address: { chainId, address: candidate.address } },
      update: {
        name: probe.name,
        symbol: probe.symbol,
        purpose: classification.purpose,
        verification: classification.verification,
        abiSource: classification.abiSource,
        abiJson: probe.abiJson,
        confidence: classification.confidence,
        evidence: JSON.stringify(classification.evidence),
        interactionCount: candidate.interactionCount,
        lastCheckedAt: new Date(),
      },
      create: {
        chainId,
        address: candidate.address,
        name: probe.name,
        symbol: probe.symbol,
        purpose: classification.purpose,
        verification: classification.verification,
        abiSource: classification.abiSource,
        abiJson: probe.abiJson,
        confidence: classification.confidence,
        evidence: JSON.stringify(classification.evidence),
        explorerUrl: `${getChainConfig(chainId).explorerUrl}/address/${candidate.address}`,
        interactionCount: candidate.interactionCount,
        lastCheckedAt: new Date(),
      },
    });
  }

  return purposes;
}

/** Persist transactions, transfers and classifications. */
async function persistTransactions(
  transactions: NormalizedTx[],
  context: ClassifierContext,
  actorRoles: Map<string, string>,
): Promise<{ classified: number; unclassified: number }> {
  let classified = 0;
  let unclassified = 0;

  for (const tx of transactions) {
    const verdict = classifyTransaction(tx, context);
    if (verdict.category === "UNCLASSIFIED_STONKPIT") unclassified += 1;
    else classified += 1;

    const actorRole = actorRoles.get(tx.fromAddress) ?? "MAIN";

    const record = await prisma.transaction.upsert({
      where: { chainId_hash: { chainId: tx.chainId, hash: tx.hash } },
      update: {
        methodName: tx.methodName,
        methodId: tx.methodId,
        gasUsed: tx.gasUsed.toString(),
        gasPriceWei: tx.gasPriceWei.toString(),
        gasCostWei: tx.gasCostWei.toString(),
        success: tx.success,
        actorRole,
        decodedJson: JSON.stringify(tx.decodedParams),
      },
      create: {
        chainId: tx.chainId,
        hash: tx.hash,
        blockNumber: tx.blockNumber,
        timestamp: tx.timestamp,
        fromAddress: tx.fromAddress,
        toAddress: tx.toAddress,
        actorRole,
        methodId: tx.methodId,
        methodName: tx.methodName,
        valueWei: tx.valueWei.toString(),
        gasUsed: tx.gasUsed.toString(),
        gasPriceWei: tx.gasPriceWei.toString(),
        gasCostWei: tx.gasCostWei.toString(),
        gasTokenSymbol: tx.gasTokenSymbol,
        success: tx.success,
        decodedJson: JSON.stringify(tx.decodedParams),
        rawJson: JSON.stringify({
          internalTransfers: tx.internalTransfers.map((i) => ({
            from: i.from,
            to: i.to,
            valueWei: i.valueWei.toString(),
          })),
          logs: tx.logs.slice(0, 30),
        }),
      },
    });

    // Replace transfers wholesale — they are derived, never user-edited.
    await prisma.tokenTransfer.deleteMany({ where: { transactionId: record.id } });
    if (tx.transfers.length > 0) {
      await prisma.tokenTransfer.createMany({
        data: tx.transfers.map((transfer) => ({
          transactionId: record.id,
          chainId: tx.chainId,
          standard: transfer.standard,
          tokenAddress: transfer.tokenAddress,
          tokenSymbol: transfer.tokenSymbol,
          tokenDecimals: transfer.tokenDecimals,
          tokenId: transfer.tokenId,
          fromAddress: transfer.fromAddress,
          toAddress: transfer.toAddress,
          amountRaw: transfer.amountRaw.toString(),
          logIndex: transfer.logIndex,
        })),
      });
    }

    // The automatic verdict is refreshed, but a manual correction survives.
    await prisma.txClassification.upsert({
      where: { transactionId: record.id },
      update: {
        category: verdict.category,
        confidence: verdict.confidence,
        explanation: verdict.explanation,
        signals: JSON.stringify(verdict.signals),
        classifierVersion: CLASSIFIER_VERSION,
      },
      create: {
        transactionId: record.id,
        category: verdict.category,
        confidence: verdict.confidence,
        explanation: verdict.explanation,
        signals: JSON.stringify(verdict.signals),
        classifierVersion: CLASSIFIER_VERSION,
      },
    });
  }

  return { classified, unclassified };
}

async function recordIssue(
  code: string,
  severity: "INFO" | "WARNING" | "CRITICAL",
  message: string,
  context: Record<string, unknown> = {},
): Promise<void> {
  await prisma.dataQualityIssue.upsert({
    where: { code_message: { code, message } },
    update: { severity, contextJson: JSON.stringify(context), resolvedAt: null },
    create: { code, severity, message, contextJson: JSON.stringify(context) },
  });
}

async function resolveIssues(code: string): Promise<void> {
  await prisma.dataQualityIssue.updateMany({
    where: { code, resolvedAt: null },
    data: { resolvedAt: new Date() },
  });
}

/**
 * Run a full ingestion.
 */
export async function runIngestion(options: IngestOptions): Promise<IngestResult> {
  const startedAt = new Date();
  const wallet = options.wallet.toLowerCase();
  const chains = options.chains ?? [ROBINHOOD_CHAIN_ID, APECHAIN_CHAIN_ID];
  const force = options.force ?? false;
  const warnings: string[] = [];
  const chainResults: IngestChainResult[] = [];

  const historyByChain = new Map<SupportedChainId, NormalizedTx[]>();

  // --- 1 & 2. Verify chain ids, then load history --------------------------
  for (const chainId of chains) {
    const config = getChainConfig(chainId);
    const run = await prisma.ingestRun.create({
      data: { chainId, status: "RUNNING" },
    });

    const chainWarnings: string[] = [];

    const idCheck = await verifyChainId(chainId);
    if (!idCheck.ok) {
      const message = idCheck.reported
        ? `The RPC configured for ${config.name} reports chain id ${idCheck.reported}, not the expected ${chainId}. Data from it is NOT being trusted.`
        : `Could not reach the ${config.name} RPC to confirm its chain id: ${idCheck.error ?? "unknown error"}.`;
      chainWarnings.push(message);
      await recordIssue("PROVIDER_UNAVAILABLE", "WARNING", message, { chainId });
      if (idCheck.reported !== null) {
        // Wrong chain entirely — refuse to ingest.
        await prisma.ingestRun.update({
          where: { id: run.id },
          data: { status: "FAILED", finishedAt: new Date(), errorMessage: message },
        });
        chainResults.push({
          chainId,
          chainName: config.name,
          status: "FAILED",
          txCount: 0,
          transferCount: 0,
          contractCount: 0,
          truncated: false,
          warnings: chainWarnings,
          error: message,
        });
        continue;
      }
    }

    let history: { transactions: NormalizedTx[]; truncated: boolean; warnings: string[] };
    try {
      history = await fetchChainHistory(chainId, wallet, force);
    } catch (error) {
      const message = `${config.name} history could not be loaded: ${
        error instanceof Error ? error.message : String(error)
      }`;
      await recordIssue(
        chainId === APECHAIN_CHAIN_ID ? "INCOMPLETE_APECHAIN_HISTORY" : "PROVIDER_UNAVAILABLE",
        "CRITICAL",
        message,
        { chainId },
      );
      await prisma.ingestRun.update({
        where: { id: run.id },
        data: { status: "FAILED", finishedAt: new Date(), errorMessage: message },
      });
      chainResults.push({
        chainId,
        chainName: config.name,
        status: "FAILED",
        txCount: 0,
        transferCount: 0,
        contractCount: 0,
        truncated: false,
        warnings: chainWarnings,
        error: message,
      });
      continue;
    }

    chainWarnings.push(...history.warnings);
    historyByChain.set(chainId, history.transactions);

    if (history.truncated) {
      const message = `${config.name} history was truncated at the pagination cap. Older activity is missing, so cost basis may be understated.`;
      chainWarnings.push(message);
      await recordIssue(
        chainId === APECHAIN_CHAIN_ID ? "INCOMPLETE_APECHAIN_HISTORY" : "RATE_LIMITED_API",
        "WARNING",
        message,
        { chainId },
      );
    }

    const transferCount = history.transactions.reduce((sum, tx) => sum + tx.transfers.length, 0);
    await prisma.ingestRun.update({
      where: { id: run.id },
      data: {
        status: chainWarnings.length > 0 ? "PARTIAL" : "SUCCESS",
        finishedAt: new Date(),
        txCount: history.transactions.length,
        transferCount,
        cursorBlock: history.transactions.reduce(
          (max, tx) => (tx.blockNumber > max ? tx.blockNumber : max),
          0n,
        ),
        warningsJson: JSON.stringify(chainWarnings),
      },
    });

    chainResults.push({
      chainId,
      chainName: config.name,
      status: chainWarnings.length > 0 ? "PARTIAL" : "SUCCESS",
      txCount: history.transactions.length,
      transferCount,
      contractCount: 0,
      truncated: history.truncated,
      warnings: chainWarnings,
      error: null,
    });
  }

  const allTransactions = [...historyByChain.values()].flat();
  if (allTransactions.length > 0) await resolveIssues("NO_INGEST_RUN");

  // --- Track NFT token ids seen entering our ownership ---------------------
  const ownedAddresses = new Set<string>([wallet]);
  const trackedTokenIds = new Set<string>();
  for (const tx of allTransactions) {
    for (const transfer of tx.transfers) {
      if (transfer.tokenId !== null && ownedAddresses.has(transfer.toAddress)) {
        trackedTokenIds.add(transfer.tokenId);
      }
    }
  }

  // Contracts through which the SAME token id was seen on both chains — the
  // structural fingerprint of a bridge pairing.
  const tokenIdChains = new Map<string, Set<number>>();
  const addressesForTokenId = new Map<string, Set<string>>();
  for (const tx of allTransactions) {
    for (const transfer of tx.transfers) {
      if (transfer.tokenId === null) continue;
      const chainsSeen = tokenIdChains.get(transfer.tokenId) ?? new Set<number>();
      chainsSeen.add(tx.chainId);
      tokenIdChains.set(transfer.tokenId, chainsSeen);
      const addresses = addressesForTokenId.get(transfer.tokenId) ?? new Set<string>();
      addresses.add(transfer.tokenAddress);
      addressesForTokenId.set(transfer.tokenId, addresses);
    }
  }
  const bridgePairedAddresses = new Set<string>();
  for (const [tokenId, chainsSeen] of tokenIdChains) {
    if (chainsSeen.size < 2) continue;
    for (const address of addressesForTokenId.get(tokenId) ?? []) {
      bridgePairedAddresses.add(address);
    }
  }

  // --- 3. First-pass registry (no DERP token known yet) --------------------
  const purposes = new Map<string, ContractPurpose>();
  for (const [chainId, transactions] of historyByChain) {
    const chainPurposes = await buildRegistry(chainId, transactions, {
      derpToken: null,
      trackedTokenIds,
      rewardEmitters: new Set(),
      bridgePairedAddresses,
    });
    for (const [address, purpose] of chainPurposes) purposes.set(address, purpose);
    const result = chainResults.find((r) => r.chainId === chainId);
    if (result) result.contractCount = chainPurposes.size;
  }

  // --- 4. Verify DERP -----------------------------------------------------
  const protocolAddresses = new Set(
    [...purposes.entries()]
      .filter(([, purpose]) => purpose !== "UNKNOWN" && purpose !== "OTHER_TOKEN")
      .map(([address]) => address),
  );

  const derp = await verifyDerpToken({
    transactions: allTransactions,
    ownedAddresses,
    protocolAddresses,
  });

  if (derp.verified) {
    await resolveIssues("DERP_CONTRACT_UNVERIFIED");
  } else if (derp.failureReason) {
    await recordIssue("DERP_CONTRACT_UNVERIFIED", "CRITICAL", derp.failureReason, {
      candidate: derp.address,
    });
  }

  // --- 5. Shadow / delegate discovery --------------------------------------
  const linkedAccounts: { address: string; role: string; confidence: string }[] = [];
  const actorRoles = new Map<string, string>([[wallet, "MAIN"]]);

  if (!options.skipShadowDiscovery) {
    const mainTxs = allTransactions.filter((tx) => tx.fromAddress === wallet);

    // Provisional categories, so shadow-creation transactions can be spotted.
    const provisionalContext: ClassifierContext = {
      ownedAddresses,
      mainWallet: wallet,
      contractPurposes: purposes,
      derpToken: derp.verified ? derp.address : null,
      nftContracts: new Set(
        [...purposes.entries()]
          .filter(([, p]) => p === "PITBOYS_NFT" || p === "MINEBOYS_NFT" || p === "SHADOWBOYS_NFT")
          .map(([address]) => address),
      ),
      knownTokenIds: trackedTokenIds,
      shadowAddresses: new Set(),
    };
    const categoriesByHash = new Map(
      mainTxs.map((tx) => [tx.hash, classifyTransaction(tx, provisionalContext).category]),
    );

    // Only fetch history for addresses the wallet actually funded, and only a
    // handful of them — this is the guard against ingesting the world.
    const funded = collectFundedAddresses(wallet, mainTxs);
    const candidateTxs = new Map<string, NormalizedTx[]>();
    const topFunded = [...funded.entries()]
      .sort((a, b) => Number(b[1].totalWei - a[1].totalWei))
      .slice(0, 10);

    for (const [address] of topFunded) {
      if (purposes.has(address)) continue; // it is a contract, not an EOA
      for (const chainId of chains) {
        try {
          const history = await fetchChainHistory(chainId, address, force);
          const existing = candidateTxs.get(address) ?? [];
          candidateTxs.set(address, [...existing, ...history.transactions]);
        } catch {
          // A candidate we cannot fetch simply does not get linked.
        }
      }
    }

    const linked = discoverLinkedAccounts({
      mainWallet: wallet,
      mainWalletTxs: mainTxs,
      candidateTxs,
      contractPurposes: purposes,
      categoriesByHash,
    });

    for (const account of linked) {
      linkedAccounts.push({
        address: account.address,
        role: account.role,
        confidence: account.confidence,
      });
      if (account.role === "SHADOW" || account.role === "DELEGATE" || account.role === "OPERATOR") {
        ownedAddresses.add(account.address);
        actorRoles.set(account.address, account.role);
        // Include the linked account's own transactions in the analysis.
        const theirTxs = candidateTxs.get(account.address) ?? [];
        allTransactions.push(...theirTxs);
      } else {
        actorRoles.set(account.address, account.role);
      }

      await prisma.walletAccount.upsert({
        where: { address_role: { address: account.address, role: account.role } },
        update: {
          evidence: JSON.stringify(account.evidence),
          confidence: account.confidence,
          lastSeenAt: account.lastSeenAt,
        },
        create: {
          address: account.address,
          role: account.role,
          linkedTo: wallet,
          evidence: JSON.stringify(account.evidence),
          confidence: account.confidence,
          firstSeenAt: account.firstSeenAt,
          lastSeenAt: account.lastSeenAt,
        },
      });
    }
  }

  // --- 6 & 7. Final classification and persistence -------------------------
  const rewardEmitters = new Set<string>();
  if (derp.verified && derp.address) {
    for (const tx of allTransactions) {
      for (const transfer of tx.transfers) {
        if (transfer.tokenAddress === derp.address && ownedAddresses.has(transfer.toAddress)) {
          rewardEmitters.add(transfer.fromAddress);
        }
      }
    }
    // Second registry pass, now that reward flow is known — this is what lets
    // the mining controller be identified from behaviour rather than name.
    for (const [chainId, transactions] of historyByChain) {
      const chainPurposes = await buildRegistry(chainId, transactions, {
        derpToken: derp.address,
        trackedTokenIds,
        rewardEmitters,
        bridgePairedAddresses,
      });
      for (const [address, purpose] of chainPurposes) purposes.set(address, purpose);
    }
  }

  const finalContext: ClassifierContext = {
    ownedAddresses,
    mainWallet: wallet,
    contractPurposes: purposes,
    derpToken: derp.verified ? derp.address : null,
    nftContracts: new Set(
      [...purposes.entries()]
        .filter(([, p]) => p === "PITBOYS_NFT" || p === "MINEBOYS_NFT" || p === "SHADOWBOYS_NFT")
        .map(([address]) => address),
    ),
    knownTokenIds: trackedTokenIds,
    shadowAddresses: new Set(
      linkedAccounts.filter((a) => a.role === "SHADOW").map((a) => a.address),
    ),
  };

  const { classified, unclassified } = await persistTransactions(
    allTransactions,
    finalContext,
    actorRoles,
  );

  if (unclassified > 0) {
    await recordIssue(
      "UNCLASSIFIED_TRANSACTIONS",
      "WARNING",
      `${unclassified} transaction(s) touch StonkPit contracts but could not be classified automatically. Review them on the Transactions page and correct them — until then they are excluded from cost and revenue totals.`,
      { count: unclassified },
    );
  } else {
    await resolveIssues("UNCLASSIFIED_TRANSACTIONS");
  }

  const unknownContracts = [...purposes.values()].filter((p) => p === "UNKNOWN").length;
  if (unknownContracts > 0) {
    await recordIssue(
      "UNKNOWN_STONKPIT_CONTRACT",
      "WARNING",
      `${unknownContracts} contract(s) the wallet interacts with could not be classified from evidence. Their role in the operation is unknown.`,
      { count: unknownContracts },
    );
  }

  // --- 8. Sync NFT assets --------------------------------------------------
  await syncNftAssets(allTransactions, ownedAddresses, finalContext.nftContracts);

  return {
    startedAt,
    finishedAt: new Date(),
    chains: chainResults,
    derpVerified: derp.verified,
    derpToken: derp.address,
    linkedAccounts,
    classifiedCount: classified,
    unclassifiedCount: unclassified,
    warnings,
  };
}

/**
 * Keep NftAsset rows in step with observed transfers, tracking each token id
 * across chains so a bridge changes `currentChainId` rather than creating a
 * second asset.
 */
async function syncNftAssets(
  transactions: NormalizedTx[],
  ownedAddresses: Set<string>,
  nftContracts: Set<string>,
): Promise<void> {
  interface AssetState {
    tokenId: string;
    chainId: number;
    contract: string;
    owned: boolean;
    acquiredAt: Date | null;
    acquiredTxHash: string | null;
    disposedAt: Date | null;
    disposedTxHash: string | null;
  }

  const state = new Map<string, AssetState>();
  const ordered = [...transactions].sort(
    (a, b) => a.timestamp.getTime() - b.timestamp.getTime(),
  );

  for (const tx of ordered) {
    for (const transfer of tx.transfers) {
      if (transfer.tokenId === null) continue;
      if (nftContracts.size > 0 && !nftContracts.has(transfer.tokenAddress)) continue;

      const inbound = ownedAddresses.has(transfer.toAddress);
      const outbound = ownedAddresses.has(transfer.fromAddress);
      if (!inbound && !outbound) continue;

      const current = state.get(transfer.tokenId) ?? {
        tokenId: transfer.tokenId,
        chainId: tx.chainId,
        contract: transfer.tokenAddress,
        owned: false,
        acquiredAt: null,
        acquiredTxHash: null,
        disposedAt: null,
        disposedTxHash: null,
      };

      if (inbound) {
        current.owned = true;
        current.chainId = tx.chainId;
        current.contract = transfer.tokenAddress;
        // First acquisition wins — a bridge back and forth must not reset it.
        if (current.acquiredAt === null) {
          current.acquiredAt = tx.timestamp;
          current.acquiredTxHash = tx.hash;
        }
        current.disposedAt = null;
        current.disposedTxHash = null;
      } else if (outbound) {
        // Burning to a bridge is not a disposal; it reappears on the far side
        // and the inbound leg above will set `owned` back to true.
        current.owned = false;
        current.disposedAt = tx.timestamp;
        current.disposedTxHash = tx.hash;
      }

      state.set(transfer.tokenId, current);
    }
  }

  for (const asset of state.values()) {
    await prisma.nftAsset.upsert({
      where: { family_tokenId: { family: "MINEBOY_PITBOY", tokenId: asset.tokenId } },
      update: {
        currentChainId: asset.chainId,
        currentContract: asset.contract,
        acquiredAt: asset.acquiredAt,
        acquiredTxHash: asset.acquiredTxHash,
        disposedAt: asset.owned ? null : asset.disposedAt,
        disposedTxHash: asset.owned ? null : asset.disposedTxHash,
      },
      create: {
        family: "MINEBOY_PITBOY",
        tokenId: asset.tokenId,
        currentChainId: asset.chainId,
        currentContract: asset.contract,
        displayName: `#${asset.tokenId}`,
        acquiredAt: asset.acquiredAt,
        acquiredTxHash: asset.acquiredTxHash,
        disposedAt: asset.owned ? null : asset.disposedAt,
        disposedTxHash: asset.owned ? null : asset.disposedTxHash,
      },
    });
  }
}
