"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";
import type { AllSettings } from "@/lib/settings";

function useSave(): {
  save: (body: unknown) => Promise<void>;
  status: "idle" | "saving" | "saved" | "error";
  message: string | null;
} {
  const router = useRouter();
  const [status, setStatus] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = React.useState<string | null>(null);

  const save = React.useCallback(
    async (body: unknown): Promise<void> => {
      setStatus("saving");
      setMessage(null);
      try {
        const response = await fetch("/api/settings", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          setStatus("error");
          setMessage(
            typeof payload === "object" && payload !== null && "error" in payload
              ? String((payload as { error: unknown }).error)
              : `HTTP ${response.status}`,
          );
          return;
        }
        setStatus("saved");
        setMessage("Saved.");
        router.refresh();
      } catch (error) {
        setStatus("error");
        setMessage(error instanceof Error ? error.message : String(error));
      }
    },
    [router],
  );

  return { save, status, message };
}

function Status({
  status,
  message,
}: {
  status: string;
  message: string | null;
}): React.JSX.Element | null {
  if (!message) return null;
  return (
    <span className={status === "error" ? "text-[11px] text-bad-500" : "text-[11px] text-good-500"}>
      {message}
    </span>
  );
}

function Field({
  label,
  name,
  defaultValue,
  type = "number",
  step = "any",
  placeholder,
  hint,
}: {
  label: string;
  name: string;
  defaultValue?: string | number | null;
  type?: string;
  step?: string;
  placeholder?: string;
  hint?: string;
}): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wider text-terminal-500">{label}</span>
      <input
        name={name}
        type={type}
        step={type === "number" ? step : undefined}
        placeholder={placeholder}
        defaultValue={defaultValue ?? ""}
        className="rounded border border-terminal-700 bg-terminal-900 px-2 py-1 text-[11px] text-terminal-100 outline-none focus:border-ore-500"
      />
      {hint ? <span className="text-[9px] leading-relaxed text-terminal-600">{hint}</span> : null}
    </label>
  );
}

function SubmitButton({ label, disabled }: { label: string; disabled: boolean }): React.JSX.Element {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="rounded border border-ore-500/50 bg-ore-500/10 px-3 py-1.5 text-[11px] font-medium text-ore-400 transition-colors hover:bg-ore-500/20 disabled:opacity-60"
    >
      {label}
    </button>
  );
}

/** Optional inputs; until they are supplied electricity is EXCLUDED, not zero. */
export function ElectricityForm({
  settings,
}: {
  settings: AllSettings["electricity"];
}): React.JSX.Element {
  const { save, status, message } = useSave();

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const optional = (key: string): number | null => {
      const raw = String(form.get(key) ?? "").trim();
      return raw === "" ? null : Number(raw);
    };
    void save({
      key: "electricity",
      value: {
        miningWatts: optional("miningWatts"),
        baselineWatts: optional("baselineWatts"),
        pricePerKwh: optional("pricePerKwh"),
        miningHoursPerDay: optional("miningHoursPerDay"),
        currency: String(form.get("currency") ?? "GBP"),
      },
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Electricity</CardTitle>
        <CardDescription>
          Optional, and excluded until supplied — excluded, not assumed to be zero. Only the
          INCREMENTAL draw is charged to mining: if the machine idles at 60W and draws 210W while
          mining, mining costs 150W. The baseline would be spent anyway.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field
              label="Wattage while mining"
              name="miningWatts"
              defaultValue={settings.miningWatts}
              placeholder="e.g. 210"
            />
            <Field
              label="Baseline wattage (idle)"
              name="baselineWatts"
              defaultValue={settings.baselineWatts}
              placeholder="e.g. 60"
              hint="Subtracted, so only the extra draw is charged."
            />
            <Field
              label="Price per kWh"
              name="pricePerKwh"
              defaultValue={settings.pricePerKwh}
              placeholder="e.g. 0.27"
            />
            <Field
              label="Mining hours per day"
              name="miningHoursPerDay"
              defaultValue={settings.miningHoursPerDay}
              placeholder="e.g. 24"
            />
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wider text-terminal-500">
                Tariff currency
              </span>
              <select
                name="currency"
                defaultValue={settings.currency}
                className="rounded border border-terminal-700 bg-terminal-900 px-2 py-1 text-[11px] text-terminal-100 outline-none focus:border-ore-500"
              >
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-3">
            <SubmitButton label="Save electricity inputs" disabled={status === "saving"} />
            <Status status={status} message={message} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function MarketForm({ settings }: { settings: AllSettings["market"] }): React.JSX.Element {
  const { save, status, message } = useSave();

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const num = (key: string, fallback: number): number => {
      const raw = String(form.get(key) ?? "").trim();
      return raw === "" ? fallback : Number(raw);
    };
    void save({
      key: "market",
      value: {
        royaltyRate: num("royaltyRate", settings.royaltyRate),
        marketplaceFeeRate: num("marketplaceFeeRate", settings.marketplaceFeeRate),
        floorHaircut: num("floorHaircut", settings.floorHaircut),
        swapFeeRate: num("swapFeeRate", settings.swapFeeRate),
        tokenRiskHaircut: num("tokenRiskHaircut", settings.tokenRiskHaircut),
        opportunityCostAnnualRate: num(
          "opportunityCostAnnualRate",
          settings.opportunityCostAnnualRate,
        ),
      },
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Market and risk assumptions</CardTitle>
        <CardDescription>
          These drive liquidation values and the marginal mining decision. All are fractions:
          0.05 = 5%.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field
              label="Creator royalty"
              name="royaltyRate"
              defaultValue={settings.royaltyRate}
              hint="Charged on every NFT sale."
            />
            <Field
              label="Marketplace fee"
              name="marketplaceFeeRate"
              defaultValue={settings.marketplaceFeeRate}
            />
            <Field
              label="Floor haircut"
              name="floorHaircut"
              defaultValue={settings.floorHaircut}
              hint="Applied when only a floor ask is available, because a listing is not proceeds."
            />
            <Field
              label="Swap fee"
              name="swapFeeRate"
              defaultValue={settings.swapFeeRate}
              hint="Pool fee used in price-impact modelling."
            />
            <Field
              label="DERP risk haircut"
              name="tokenRiskHaircut"
              defaultValue={settings.tokenRiskHaircut}
              hint="Reduction applied to DERP revenue for price and liquidity risk in the mining decision."
            />
            <Field
              label="Opportunity cost (annual)"
              name="opportunityCostAnnualRate"
              defaultValue={settings.opportunityCostAnnualRate}
              hint="What the capital tied up in the NFTs could earn elsewhere."
            />
          </div>
          <div className="flex items-center gap-3">
            <SubmitButton label="Save assumptions" disabled={status === "saving"} />
            <Status status={status} message={message} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function AccountingForm({
  settings,
  display,
  wallet,
}: {
  settings: AllSettings["accounting"];
  display: AllSettings["display"];
  wallet: AllSettings["wallet"];
}): React.JSX.Element {
  const { save, status, message } = useSave();

  function submitAccounting(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save({
      key: "accounting",
      value: {
        allocationMethod: String(form.get("allocationMethod") ?? "EQUAL"),
        allocationWeights: settings.allocationWeights,
        derpValuationMethod: String(form.get("derpValuationMethod") ?? "EXECUTABLE"),
        recoveryHorizonDays: Number(form.get("recoveryHorizonDays") ?? 365),
      },
    });
  }

  function submitDisplay(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save({ key: "display", value: { currency: String(form.get("currency") ?? "GBP") } });
  }

  function submitWallet(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const token = String(form.get("confirmedDerpToken") ?? "").trim();
    void save({
      key: "wallet",
      value: {
        address: String(form.get("address") ?? wallet.address).trim(),
        confirmedDerpToken: token === "" ? null : token,
      },
    });
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Accounting</CardTitle>
          <CardDescription>
            How bulk purchases are split between NFTs, and how DERP is valued.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submitAccounting} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase tracking-wider text-terminal-500">
                  Bulk allocation method
                </span>
                <select
                  name="allocationMethod"
                  defaultValue={settings.allocationMethod}
                  className="rounded border border-terminal-700 bg-terminal-900 px-2 py-1 text-[11px] text-terminal-100 outline-none focus:border-ore-500"
                >
                  <option value="EQUAL">Equal (default)</option>
                  <option value="BY_RARITY">By rarity weight</option>
                  <option value="BY_TOKEN_PRICE">By individual token price</option>
                  <option value="MANUAL">Manual weights</option>
                </select>
                <span className="text-[9px] text-terminal-600">
                  Splits are exact — the parts always sum back to what you paid.
                </span>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase tracking-wider text-terminal-500">
                  DERP valuation method
                </span>
                <select
                  name="derpValuationMethod"
                  defaultValue={settings.derpValuationMethod}
                  className="rounded border border-terminal-700 bg-terminal-900 px-2 py-1 text-[11px] text-terminal-100 outline-none focus:border-ore-500"
                >
                  <option value="EXECUTABLE">Executable (slippage-adjusted)</option>
                  <option value="SPOT">Spot mid price</option>
                  <option value="AT_RECEIPT">Historical price at receipt</option>
                </select>
                <span className="text-[9px] text-terminal-600">
                  Executable is the honest default: it is what you could actually get.
                </span>
              </label>
              <Field
                label="Recovery horizon (days)"
                name="recoveryHorizonDays"
                defaultValue={settings.recoveryHorizonDays}
                step="1"
                hint="Period over which capital must be repaid for full-recovery break-even."
              />
            </div>
            <div className="flex items-center gap-3">
              <SubmitButton label="Save accounting" disabled={status === "saving"} />
              <Status status={status} message={message} />
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Display and wallet</CardTitle>
          <CardDescription>
            Public address only. This application is read-only and will never ask for a seed phrase,
            private key, signature or wallet connection.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={submitDisplay} className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wider text-terminal-500">
                Display currency
              </span>
              <select
                name="currency"
                defaultValue={display.currency}
                className="rounded border border-terminal-700 bg-terminal-900 px-2 py-1 text-[11px] text-terminal-100 outline-none focus:border-ore-500"
              >
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
                <option value="ETH">ETH</option>
                <option value="DERP">DERP</option>
              </select>
            </label>
            <SubmitButton label="Save currency" disabled={status === "saving"} />
          </form>

          <form onSubmit={submitWallet} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Wallet address (public)"
                name="address"
                type="text"
                defaultValue={wallet.address}
              />
              <Field
                label="Confirmed DERP token (override)"
                name="confirmedDerpToken"
                type="text"
                defaultValue={wallet.confirmedDerpToken}
                placeholder="0x… — leave blank to require automatic verification"
                hint="Setting this bypasses reward-flow verification. Only do so if you are certain: valuing a spoof token would corrupt every figure in the app."
              />
            </div>
            <div className="flex items-center gap-3">
              <SubmitButton label="Save wallet" disabled={status === "saving"} />
              <Status status={status} message={message} />
            </div>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

/** Manual price/floor overrides used when a provider is unavailable. */
export function OverrideForm(): React.JSX.Element {
  const { save, status, message } = useSave();

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const raw = String(form.get("value") ?? "").trim();
    void save({
      key: String(form.get("key") ?? "").trim(),
      value: raw === "" ? null : Number(raw),
      reason: String(form.get("reason") ?? "").trim() || undefined,
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Manual overrides</CardTitle>
        <CardDescription>
          Used only when every live provider fails. An overridden value is always tagged “User
          supplied” in the interface, so it can never be mistaken for live market data. Leave the
          value blank to clear an override.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wider text-terminal-500">Key</span>
              <select
                name="key"
                className="rounded border border-terminal-700 bg-terminal-900 px-2 py-1 text-[11px] text-terminal-100 outline-none focus:border-ore-500"
              >
                <option value="price:DERP:USD">DERP price (USD)</option>
                <option value="price:ETH:USD">ETH price (USD)</option>
                <option value="price:APE:USD">APE price (USD)</option>
                <option value="price:GBP:USD">GBP/USD rate</option>
                <option value="floor:PITBOYS">PitBoys floor (ETH)</option>
              </select>
            </label>
            <Field label="Value" name="value" placeholder="Blank to clear" />
            <Field label="Reason (optional)" name="reason" type="text" />
          </div>
          <div className="flex items-center gap-3">
            <SubmitButton label="Save override" disabled={status === "saving"} />
            <Status status={status} message={message} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
