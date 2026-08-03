/**
 * POST /api/ingest — run a full blockchain ingestion.
 *
 * Server-side only: RPC endpoints and provider API keys never reach the
 * browser. Read-only — this route reads public chain data and writes to the
 * local database. It cannot sign or send anything.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { runIngestion } from "@/lib/ingest/pipeline";
import { DEFAULT_WALLET } from "@/lib/config/protocol";
import { prisma } from "@/lib/db";
import { parseSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const bodySchema = z
  .object({
    force: z.boolean().optional(),
    skipShadowDiscovery: z.boolean().optional(),
  })
  .optional();

/** Guards against two overlapping ingestions competing for the rate limit. */
let running = false;

export async function POST(request: Request): Promise<NextResponse> {
  if (running) {
    return NextResponse.json(
      { error: "An ingestion is already running. Wait for it to finish." },
      { status: 409 },
    );
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json().catch(() => ({})));
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  running = true;
  try {
    const settingRow = await prisma.setting.findUnique({ where: { key: "wallet" } });
    const walletSettings = parseSetting("wallet", settingRow?.valueJson);
    const wallet = (walletSettings.address || DEFAULT_WALLET).toLowerCase();

    const result = await runIngestion({
      wallet,
      force: body?.force ?? false,
      ...(body?.skipShadowDiscovery !== undefined
        ? { skipShadowDiscovery: body.skipShadowDiscovery }
        : {}),
    });

    const chainSummary = result.chains
      .map((c) => `${c.chainName}: ${c.status.toLowerCase()} (${c.txCount} txs)`)
      .join("; ");

    return NextResponse.json({
      ok: true,
      summary: `${chainSummary}. DERP ${result.derpVerified ? "verified" : "NOT verified"}. ${result.linkedAccounts.length} linked account(s).`,
      result: {
        ...result,
        startedAt: result.startedAt.toISOString(),
        finishedAt: result.finishedAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  } finally {
    running = false;
  }
}
