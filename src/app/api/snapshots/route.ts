/**
 * Dashboard snapshots. Ticks, hash rate, next-print counters and shift totals
 * are browser state that cannot be reconstructed from chain history, so the
 * user records them here and the app differences consecutive snapshots.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const snapshotSchema = z.object({
  takenAt: z.string().datetime({ offset: true }).or(z.string().min(1)),
  ownedMiners: z.number().int().min(0),
  activatedMiners: z.number().int().min(0),
  miningMiners: z.number().int().min(0),
  panelCapacity: z.number().int().min(0),
  anchorTokenId: z.string().nullable().optional(),
  totalTicks: z.union([z.number(), z.string()]),
  hashRate: z.number().min(0),
  nextPrintDisplay: z.number().nullable().optional(),
  totalShifts: z.number().int().min(0),
  pendingDerpRaw: z.string().nullable().optional(),
  pitBoyMineRemaining: z.string().nullable().optional(),
  pitBoyMinePercent: z.number().nullable().optional(),
  stonkBrokerMineRemaining: z.string().nullable().optional(),
  stonkBrokerMinePercent: z.number().nullable().optional(),
  shadowSummoned: z.boolean().optional(),
  seatsHired: z.boolean().optional(),
  miningFeesSet: z.boolean().optional(),
  gasTankReady: z.boolean().optional(),
  autoMode: z.boolean().optional(),
  notes: z.string().nullable().optional(),
});

export async function GET(): Promise<NextResponse> {
  const rows = await prisma.dashboardSnapshot.findMany({ orderBy: { takenAt: "desc" } });
  return NextResponse.json({
    snapshots: rows.map((row) => ({ ...row, totalTicks: row.totalTicks.toString() })),
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = snapshotSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid snapshot.",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const takenAt = new Date(data.takenAt);
  if (Number.isNaN(takenAt.getTime())) {
    return NextResponse.json({ error: "takenAt is not a valid date." }, { status: 400 });
  }

  let totalTicks: bigint;
  try {
    totalTicks = BigInt(String(data.totalTicks).replace(/[,\s]/g, ""));
  } catch {
    return NextResponse.json({ error: "totalTicks must be a whole number." }, { status: 400 });
  }

  const created = await prisma.dashboardSnapshot.create({
    data: {
      takenAt,
      ownedMiners: data.ownedMiners,
      activatedMiners: data.activatedMiners,
      miningMiners: data.miningMiners,
      panelCapacity: data.panelCapacity,
      anchorTokenId: data.anchorTokenId ?? null,
      totalTicks,
      hashRate: data.hashRate,
      nextPrintDisplay: data.nextPrintDisplay ?? null,
      totalShifts: data.totalShifts,
      pendingDerpRaw: data.pendingDerpRaw ?? null,
      pitBoyMineRemaining: data.pitBoyMineRemaining ?? null,
      pitBoyMinePercent: data.pitBoyMinePercent ?? null,
      stonkBrokerMineRemaining: data.stonkBrokerMineRemaining ?? null,
      stonkBrokerMinePercent: data.stonkBrokerMinePercent ?? null,
      shadowSummoned: data.shadowSummoned ?? false,
      seatsHired: data.seatsHired ?? false,
      miningFeesSet: data.miningFeesSet ?? false,
      gasTankReady: data.gasTankReady ?? false,
      autoMode: data.autoMode ?? false,
      notes: data.notes ?? null,
      source: "DASHBOARD",
    },
  });

  // A second snapshot unlocks tick, shift and depletion rates.
  const count = await prisma.dashboardSnapshot.count();
  if (count >= 2) {
    await prisma.dataQualityIssue.updateMany({
      where: { code: "MISSING_DASHBOARD_SNAPSHOTS", resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
  }

  return NextResponse.json({
    ok: true,
    snapshot: { ...created, totalTicks: created.totalTicks.toString() },
    unlocked: count >= 2,
  });
}
