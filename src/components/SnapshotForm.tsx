"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";

interface LatestHint {
  ownedMiners: number;
  activatedMiners: number;
  miningMiners: number;
  totalTicks: string;
  hashRate: number;
  totalShifts: number;
}

/**
 * Manual dashboard snapshot capture.
 *
 * Ticks, hash rate, the next-print counter and shift totals are browser state
 * that cannot be recovered from chain history, so they are typed in here. Each
 * new snapshot unlocks another interval of measured rates.
 */
export function SnapshotForm({ latest }: { latest: LatestHint | null }): React.JSX.Element {
  const router = useRouter();
  const [status, setStatus] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setStatus("saving");
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const num = (key: string): number => Number(form.get(key) ?? 0);
    const str = (key: string): string => String(form.get(key) ?? "").trim();

    const payload = {
      takenAt: str("takenAt") ? new Date(str("takenAt")).toISOString() : new Date().toISOString(),
      ownedMiners: num("ownedMiners"),
      activatedMiners: num("activatedMiners"),
      miningMiners: num("miningMiners"),
      panelCapacity: num("panelCapacity"),
      anchorTokenId: str("anchorTokenId") || null,
      totalTicks: str("totalTicks").replace(/[,\s]/g, "") || "0",
      hashRate: num("hashRate"),
      nextPrintDisplay: str("nextPrintDisplay") ? num("nextPrintDisplay") : null,
      totalShifts: num("totalShifts"),
      pendingDerpRaw: str("pendingDerpRaw") || null,
      pitBoyMineRemaining: str("pitBoyMineRemaining").replace(/[,\s]/g, "") || null,
      pitBoyMinePercent: str("pitBoyMinePercent") ? num("pitBoyMinePercent") : null,
      stonkBrokerMineRemaining: str("stonkBrokerMineRemaining").replace(/[,\s]/g, "") || null,
      stonkBrokerMinePercent: str("stonkBrokerMinePercent") ? num("stonkBrokerMinePercent") : null,
      shadowSummoned: form.get("shadowSummoned") === "on",
      seatsHired: form.get("seatsHired") === "on",
      miningFeesSet: form.get("miningFeesSet") === "on",
      gasTankReady: form.get("gasTankReady") === "on",
      autoMode: form.get("autoMode") === "on",
      notes: str("notes") || null,
    };

    try {
      const response = await fetch("/api/snapshots", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setStatus("error");
        setMessage(
          typeof body === "object" && body !== null && "error" in body
            ? String((body as { error: unknown }).error)
            : `HTTP ${response.status}`,
        );
        return;
      }
      setStatus("saved");
      setMessage("Snapshot recorded. Rates between snapshots are now measurable.");
      router.refresh();
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a dashboard snapshot</CardTitle>
        <CardDescription>
          Read these off the StonkPit dashboard. Each snapshot lets the app measure ticks, shifts,
          miner-hours and mine depletion over the interval since the last one — none of which is
          recoverable from blockchain history.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Snapshot time" name="takenAt" type="datetime-local" required />
            <Field label="Owned miners" name="ownedMiners" type="number" defaultValue={latest?.ownedMiners ?? 9} required />
            <Field label="Activated" name="activatedMiners" type="number" defaultValue={latest?.activatedMiners ?? 9} required />
            <Field label="Currently mining" name="miningMiners" type="number" defaultValue={latest?.miningMiners ?? 9} required />
            <Field label="Panel capacity" name="panelCapacity" type="number" defaultValue={16} required />
            <Field label="Anchor token id" name="anchorTokenId" defaultValue="2732" />
            <Field label="Total ticks" name="totalTicks" defaultValue={latest?.totalTicks ?? ""} required />
            <Field label="Hash rate (H/s)" name="hashRate" type="number" step="any" defaultValue={latest?.hashRate ?? ""} required />
            <Field label="Next print display" name="nextPrintDisplay" type="number" step="any" />
            <Field label="Total shifts" name="totalShifts" type="number" defaultValue={latest?.totalShifts ?? 0} required />
            <Field label="Pending DERP (base units)" name="pendingDerpRaw" />
            <Field label="PitBoy mine remaining" name="pitBoyMineRemaining" />
            <Field label="PitBoy mine %" name="pitBoyMinePercent" type="number" step="any" />
            <Field label="StonkBroker mine remaining" name="stonkBrokerMineRemaining" />
            <Field label="StonkBroker mine %" name="stonkBrokerMinePercent" type="number" step="any" />
          </div>

          <div className="flex flex-wrap gap-4">
            <Check label="Shadow summoned" name="shadowSummoned" defaultChecked />
            <Check label="Seats hired" name="seatsHired" defaultChecked />
            <Check label="Mining fees set" name="miningFeesSet" defaultChecked />
            <Check label="Gas tank ready" name="gasTankReady" defaultChecked />
            <Check label="Auto mode" name="autoMode" defaultChecked />
          </div>

          <Field label="Notes" name="notes" />

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={status === "saving"}
              className="rounded border border-ore-500/50 bg-ore-500/10 px-3 py-1.5 text-[11px] font-medium text-ore-400 transition-colors hover:bg-ore-500/20 disabled:opacity-60"
            >
              {status === "saving" ? "Saving…" : "Save snapshot"}
            </button>
            {message ? (
              <span
                className={
                  status === "error"
                    ? "text-[11px] text-bad-500"
                    : "text-[11px] text-good-500"
                }
              >
                {message}
              </span>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  name,
  type = "text",
  defaultValue,
  step,
  required,
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
  step?: string;
  required?: boolean;
}): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wider text-terminal-500">{label}</span>
      <input
        name={name}
        type={type}
        step={step}
        required={required}
        defaultValue={defaultValue}
        className="rounded border border-terminal-700 bg-terminal-900 px-2 py-1 text-[11px] text-terminal-100 outline-none focus:border-ore-500"
      />
    </label>
  );
}

function Check({
  label,
  name,
  defaultChecked,
}: {
  label: string;
  name: string;
  defaultChecked?: boolean;
}): React.JSX.Element {
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-terminal-300">
      <input
        type="checkbox"
        name={name}
        defaultChecked={defaultChecked}
        className="h-3 w-3 accent-[var(--color-ore-500)]"
      />
      {label}
    </label>
  );
}
