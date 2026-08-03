/**
 * PATCH /api/classifications — correct a transaction's category by hand.
 *
 * The correction is stored as `manualCategory` on TxClassification. The raw
 * Transaction row and the automatic verdict are left untouched, so a manual
 * fix never destroys the underlying chain data or the classifier's reasoning.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { TX_CATEGORIES } from "@/lib/domain/enums";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  transactionId: z.string().min(1),
  /** null clears the correction and restores the automatic verdict. */
  manualCategory: z.enum(TX_CATEGORIES).nullable(),
  note: z.string().max(500).nullable().optional(),
});

export async function PATCH(request: Request): Promise<NextResponse> {
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid correction.",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 },
    );
  }

  const { transactionId, manualCategory, note } = parsed.data;

  const existing = await prisma.txClassification.findUnique({ where: { transactionId } });
  if (!existing) {
    return NextResponse.json(
      { error: "No classification exists for that transaction." },
      { status: 404 },
    );
  }

  const updated = await prisma.txClassification.update({
    where: { transactionId },
    data: {
      manualCategory,
      manualNote: note ?? null,
      manualSetAt: manualCategory === null ? null : new Date(),
    },
  });

  return NextResponse.json({
    ok: true,
    classification: {
      automatic: updated.category,
      manual: updated.manualCategory,
      effective: updated.manualCategory ?? updated.category,
    },
  });
}
