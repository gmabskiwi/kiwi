/**
 * Settings and manual overrides.
 *
 * Manual overrides exist so a missing provider does not stop the analysis —
 * but an overridden value is always tagged USER in the UI, so it is never
 * mistaken for live market data.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { SETTINGS_SCHEMAS, type SettingsKey } from "@/lib/settings";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  key: z.enum(["electricity", "market", "accounting", "display", "wallet"]),
  value: z.unknown(),
});

const overrideSchema = z.object({
  /** e.g. "price:DERP:USD", "floor:PITBOYS". */
  key: z.string().min(1).max(120),
  value: z.number().finite().nullable(),
  reason: z.string().max(300).optional(),
});

export async function GET(): Promise<NextResponse> {
  const [settings, overrides] = await Promise.all([
    prisma.setting.findMany(),
    prisma.manualOverride.findMany(),
  ]);
  return NextResponse.json({ settings, overrides });
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const body: unknown = await request.json().catch(() => null);

  const asOverride = overrideSchema.safeParse(body);
  const asSetting = patchSchema.safeParse(body);

  if (asSetting.success) {
    const key = asSetting.data.key as SettingsKey;
    const validated = SETTINGS_SCHEMAS[key].safeParse(asSetting.data.value);
    if (!validated.success) {
      return NextResponse.json(
        {
          error: `Invalid ${key} settings.`,
          issues: validated.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
        },
        { status: 400 },
      );
    }
    await prisma.setting.upsert({
      where: { key },
      update: { valueJson: JSON.stringify(validated.data) },
      create: { key, valueJson: JSON.stringify(validated.data) },
    });

    // Supplying electricity inputs clears the standing warning.
    if (key === "electricity") {
      const electricity = validated.data as unknown as {
        miningWatts: number | null;
        pricePerKwh: number | null;
        miningHoursPerDay: number | null;
      };
      const configured =
        electricity.miningWatts !== null &&
        electricity.pricePerKwh !== null &&
        electricity.miningHoursPerDay !== null;
      await prisma.dataQualityIssue.updateMany({
        where: { code: "MISSING_ELECTRICITY_INPUTS", resolvedAt: null },
        data: { resolvedAt: configured ? new Date() : null },
      });
    }

    return NextResponse.json({ ok: true, key, value: validated.data });
  }

  if (asOverride.success) {
    const { key, value, reason } = asOverride.data;
    if (value === null) {
      await prisma.manualOverride.deleteMany({ where: { key } });
      return NextResponse.json({ ok: true, cleared: key });
    }
    await prisma.manualOverride.upsert({
      where: { key },
      update: { valueJson: JSON.stringify(value), reason: reason ?? null, setAt: new Date() },
      create: { key, valueJson: JSON.stringify(value), reason: reason ?? null },
    });
    return NextResponse.json({ ok: true, override: { key, value } });
  }

  return NextResponse.json(
    { error: "Body must be either a settings patch or a manual override." },
    { status: 400 },
  );
}
