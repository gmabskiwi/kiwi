"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { TX_CATEGORIES, TX_CATEGORY_LABELS, type TxCategory } from "@/lib/domain/enums";

/**
 * Manual classification correction.
 *
 * Writes a `manualCategory` override. The raw transaction and the classifier's
 * own verdict are never modified, so a correction is always reversible and the
 * original reasoning stays auditable.
 */
export function ClassificationEditor({
  transactionId,
  automatic,
  manual,
}: {
  transactionId: string;
  automatic: TxCategory;
  manual: TxCategory | null;
}): React.JSX.Element {
  const router = useRouter();
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function update(value: string): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/classifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          transactionId,
          manualCategory: value === "__auto__" ? null : value,
        }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        setError(
          typeof body === "object" && body !== null && "error" in body
            ? String((body as { error: unknown }).error)
            : `HTTP ${response.status}`,
        );
        return;
      }
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-0.5">
      <select
        value={manual ?? "__auto__"}
        disabled={saving}
        onChange={(event) => void update(event.target.value)}
        className="max-w-[180px] rounded border border-terminal-700 bg-terminal-900 px-1 py-0.5 text-[10px] text-terminal-200 outline-none focus:border-ore-500 disabled:opacity-50"
      >
        <option value="__auto__">
          Auto: {TX_CATEGORY_LABELS[automatic] ?? automatic}
        </option>
        {TX_CATEGORIES.map((category) => (
          <option key={category} value={category}>
            {TX_CATEGORY_LABELS[category]}
          </option>
        ))}
      </select>
      {error ? <span className="text-[9px] text-bad-500">{error}</span> : null}
    </div>
  );
}
