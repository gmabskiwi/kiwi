/**
 * Seeds the supplied dashboard snapshot, the nine NFTs and the default
 * settings. Idempotent — safe to re-run.
 */

import { PrismaClient } from "@prisma/client";
import { ANCHOR_TOKEN_ID, DEFAULT_WALLET, SEED_SNAPSHOT } from "../src/lib/config/protocol";
import { ROBINHOOD_CHAIN_ID } from "../src/lib/config/chains";
import { DEFAULT_SETTINGS, SETTINGS_KEYS } from "../src/lib/settings";

const prisma = new PrismaClient();

async function main(): Promise<void> {
  // --- Main wallet ---------------------------------------------------------
  await prisma.walletAccount.upsert({
    where: { address_role: { address: DEFAULT_WALLET, role: "MAIN" } },
    update: {},
    create: {
      address: DEFAULT_WALLET,
      role: "MAIN",
      label: "Main wallet",
      confidence: "HIGH",
      evidence: JSON.stringify([
        {
          kind: "USER_CONFIRMED",
          detail: "Supplied by the user as the wallet that purchased all nine NFTs.",
        },
      ]),
    },
  });

  // --- Dashboard snapshot --------------------------------------------------
  const existing = await prisma.dashboardSnapshot.findFirst({
    where: { takenAt: SEED_SNAPSHOT.takenAt },
  });

  if (!existing) {
    await prisma.dashboardSnapshot.create({
      data: {
        takenAt: SEED_SNAPSHOT.takenAt,
        ownedMiners: SEED_SNAPSHOT.ownedMiners,
        activatedMiners: SEED_SNAPSHOT.activatedMiners,
        miningMiners: SEED_SNAPSHOT.miningMiners,
        panelCapacity: SEED_SNAPSHOT.panelCapacity,
        anchorTokenId: SEED_SNAPSHOT.anchorTokenId,
        totalTicks: SEED_SNAPSHOT.totalTicks,
        hashRate: SEED_SNAPSHOT.hashRate,
        nextPrintDisplay: SEED_SNAPSHOT.nextPrintDisplay,
        totalShifts: SEED_SNAPSHOT.totalShifts,
        pitBoyMineRemaining: SEED_SNAPSHOT.pitBoyMineRemaining,
        pitBoyMinePercent: SEED_SNAPSHOT.pitBoyMinePercent,
        stonkBrokerMineRemaining: SEED_SNAPSHOT.stonkBrokerMineRemaining,
        stonkBrokerMinePercent: SEED_SNAPSHOT.stonkBrokerMinePercent,
        shadowSummoned: SEED_SNAPSHOT.shadowSummoned,
        seatsHired: SEED_SNAPSHOT.seatsHired,
        miningFeesSet: SEED_SNAPSHOT.miningFeesSet,
        gasTankReady: SEED_SNAPSHOT.gasTankReady,
        autoMode: SEED_SNAPSHOT.autoMode,
        notes: SEED_SNAPSHOT.notes,
        source: "DASHBOARD",
      },
    });
    console.log("Seeded the baseline dashboard snapshot.");
  } else {
    console.log("Baseline snapshot already present; left untouched.");
  }

  // --- The anchor ----------------------------------------------------------
  // Only the anchor is seeded by token id, because it is the one id the
  // dashboard actually reveals. The other eight are discovered from chain
  // history during ingestion rather than invented here.
  await prisma.nftAsset.upsert({
    where: { family_tokenId: { family: "MINEBOY_PITBOY", tokenId: ANCHOR_TOKEN_ID } },
    update: { isAnchor: true },
    create: {
      family: "MINEBOY_PITBOY",
      tokenId: ANCHOR_TOKEN_ID,
      currentChainId: ROBINHOOD_CHAIN_ID,
      displayName: `ShadowBoy #${ANCHOR_TOKEN_ID}`,
      isAnchor: true,
      activated: true,
      mining: true,
      notes:
        "Panel anchor. Transferring it deactivates every paid activation; they reactivate only if the anchor returns.",
    },
  });

  // --- Settings ------------------------------------------------------------
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.setting.upsert({
      where: { key },
      update: {},
      create: { key, valueJson: JSON.stringify(value) },
    });
  }

  // --- Baseline data-quality issues ---------------------------------------
  // Recorded up front so the app opens honest about what it does not know.
  const issues = [
    {
      code: "MISSING_ELECTRICITY_INPUTS",
      severity: "WARNING",
      message:
        "Electricity is excluded from all profit figures until device wattage, tariff and mining hours are supplied in Settings. Excluded is not the same as zero — profit is overstated by an unknown amount.",
    },
    {
      code: "MISSING_DASHBOARD_SNAPSHOTS",
      severity: "WARNING",
      message:
        "Only one dashboard snapshot exists. Tick rate, shift rate and mine depletion cannot be measured until a second snapshot is added.",
    },
    {
      code: "NO_INGEST_RUN",
      severity: "CRITICAL",
      message:
        "No blockchain ingestion has run yet. Costs, emissions and profit are unknown until the wallet history has been loaded from Robinhood Chain and ApeChain.",
    },
    {
      code: "DERP_CONTRACT_UNVERIFIED",
      severity: "CRITICAL",
      message:
        "The DERP token contract has not been verified against this wallet's own reward history. It is not being used for valuation until it is.",
    },
  ];

  for (const issue of issues) {
    await prisma.dataQualityIssue.upsert({
      where: { code_message: { code: issue.code, message: issue.message } },
      update: {},
      create: issue,
    });
  }

  console.log(`Seed complete. ${SETTINGS_KEYS.length} settings ensured.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
