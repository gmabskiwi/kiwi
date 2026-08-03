import * as React from "react";
import { buildReport } from "@/lib/analysis/report";
import { makeFormatter } from "@/lib/display";
import { DataQualityBanner } from "@/components/DataQualityBanner";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui/primitives";
import {
  DecaySensitivityChart,
  ProfitVsPriceChart,
  ProjectionChart,
  CHART_COLORS,
} from "@/components/charts";
import { HORIZONS_DAYS, isProjection, type ProjectionResult } from "@/lib/calc/projections";
import type { ScenarioCase } from "@/lib/domain/enums";
import { formatNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

const SCENARIO_COLOR: Record<ScenarioCase, string> = {
  CONSERVATIVE: CHART_COLORS.bad,
  BASE: CHART_COLORS.ore,
  OPTIMISTIC: CHART_COLORS.good,
};

const SCENARIO_LABEL: Record<ScenarioCase, string> = {
  CONSERVATIVE: "Conservative",
  BASE: "Base",
  OPTIMISTIC: "Optimistic",
};

export default async function ScenariosPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const fmt = makeFormatter(report.settings.display.currency, report.rates);

  const cases: ScenarioCase[] = ["CONSERVATIVE", "BASE", "OPTIMISTIC"];
  const available = cases
    .map((key) => ({ key, result: report.projections[key] }))
    .filter((entry): entry is { key: ScenarioCase; result: ProjectionResult } =>
      isProjection(entry.result),
    );

  const chartSeries = available.map((entry) => ({
    name: SCENARIO_LABEL[entry.key],
    color: SCENARIO_COLOR[entry.key],
    data: entry.result.days
      .filter((d) => d.day % 5 === 0)
      .map((d) => ({ day: d.day, cumulativeNetUsd: d.cumulativeNetUsd })),
  }));

  const blockedReason = (() => {
    const first = cases
      .map((key) => report.projections[key])
      .find((result) => !isProjection(result));
    return first && "unavailable" in first ? (first.unavailable.note ?? null) : null;
  })();

  return (
    <>
      <PageHeader
        title="Scenarios"
        description="Three explicit futures, not one prediction. Every case decays emissions — including the optimistic one — because a mine with a finite balance and growing competition does not hold its rate."
      />

      <DataQualityBanner issues={report.dataQuality} limit={2} />

      {available.length === 0 ? (
        <EmptyState
          title="Projections unavailable"
          body={
            blockedReason ??
            "A projection needs a measured DERP emission rate and a DERP price. Ingest chain data, verify the DERP contract, and configure a price provider or a manual price override."
          }
        />
      ) : (
        <>
          <Card className="mb-4">
            <CardHeader>
              <CardTitle>Cumulative net profit by scenario</CardTitle>
              <CardDescription>
                Where each path crosses zero is when the operation starts making money on a
                forward-looking basis. Sunk costs are not in these lines — they are already spent.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ProjectionChart
                series={chartSeries}
                currencyLabel="$"
                emptyReason="No scenario could be computed."
              />
            </CardContent>
          </Card>

          <Card className="mb-4">
            <CardHeader>
              <CardTitle>Outcomes by horizon</CardTitle>
              <CardDescription>
                7, 30, 90, 180 and 365 days. The spread between conservative and optimistic is the
                honest answer — the base case alone would be false precision.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <thead>
                  <tr>
                    <Th>Scenario</Th>
                    <Th>Metric</Th>
                    {HORIZONS_DAYS.map((h) => (
                      <Th key={h} className="text-right">
                        {h}d
                      </Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {available.flatMap((entry) => [
                    <tr key={`${entry.key}-derp`}>
                      <Td rowSpan={3} className="align-middle">
                        <Badge
                          tone={
                            entry.key === "CONSERVATIVE"
                              ? "bad"
                              : entry.key === "OPTIMISTIC"
                                ? "good"
                                : "ore"
                          }
                        >
                          {SCENARIO_LABEL[entry.key]}
                        </Badge>
                      </Td>
                      <Td className="text-terminal-400">DERP emitted</Td>
                      {HORIZONS_DAYS.map((h) => (
                        <Td key={h} className="tabular text-right">
                          {formatNumber(entry.result.byHorizon[h].derpEmitted, 0)}
                        </Td>
                      ))}
                    </tr>,
                    <tr key={`${entry.key}-gross`}>
                      <Td className="text-terminal-400">Gross revenue</Td>
                      {HORIZONS_DAYS.map((h) => (
                        <Td key={h} className="tabular text-right">
                          ${formatNumber(entry.result.byHorizon[h].grossRevenueUsd, 0)}
                        </Td>
                      ))}
                    </tr>,
                    <tr key={`${entry.key}-net`}>
                      <Td className="text-terminal-400">Net profit</Td>
                      {HORIZONS_DAYS.map((h) => {
                        const value = entry.result.byHorizon[h].netProfitUsd;
                        return (
                          <Td
                            key={h}
                            className={`tabular text-right font-medium ${
                              value >= 0 ? "text-good-500" : "text-bad-500"
                            }`}
                          >
                            ${formatNumber(value, 0)}
                          </Td>
                        );
                      })}
                    </tr>,
                  ])}
                </tbody>
              </Table>
            </CardContent>
          </Card>

          {/* Assumptions */}
          <Card className="mb-4">
            <CardHeader>
              <CardTitle>Assumptions behind each case</CardTitle>
              <CardDescription>
                These are editable defaults, not forecasts. Change them in Settings to reflect your
                own view.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <thead>
                  <tr>
                    <Th>Assumption</Th>
                    {available.map((entry) => (
                      <Th key={entry.key} className="text-right">
                        {SCENARIO_LABEL[entry.key]}
                      </Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <AssumptionRow
                    label="DERP price change over horizon"
                    entries={available}
                    get={(a) => `${(a.derpPriceChange * 100).toFixed(0)}%`}
                  />
                  <AssumptionRow
                    label="Daily emission decay"
                    entries={available}
                    get={(a) => `${(a.dailyEmissionDecay * 100).toFixed(2)}%/day`}
                  />
                  <AssumptionRow
                    label="Mining uptime"
                    entries={available}
                    get={(a) => `${(a.uptime * 100).toFixed(0)}%`}
                  />
                  <AssumptionRow
                    label="Miner count"
                    entries={available}
                    get={(a) => a.minerCount.toString()}
                  />
                  <AssumptionRow
                    label="Shift fees / miner / day"
                    entries={available}
                    get={(a) => `$${a.shiftFeePerMinerDayUsd.toFixed(3)}`}
                  />
                  <AssumptionRow
                    label="Gas / miner / day"
                    entries={available}
                    get={(a) => `$${a.gasPerMinerDayUsd.toFixed(3)}`}
                  />
                  <AssumptionRow
                    label="Electricity / day"
                    entries={available}
                    get={(a) =>
                      a.electricityPerDayUsd === null
                        ? "EXCLUDED"
                        : `$${a.electricityPerDayUsd.toFixed(2)}`
                    }
                  />
                  <AssumptionRow
                    label="NFT floor change"
                    entries={available}
                    get={(a) => `${(a.nftFloorChange * 100).toFixed(0)}%`}
                  />
                  <AssumptionRow
                    label="Slippage on sales"
                    entries={available}
                    get={(a) => `${(a.slippage * 100).toFixed(1)}%`}
                  />
                </tbody>
              </Table>
              {available.some((e) => e.result.assumptions.electricityPerDayUsd === null) ? (
                <p className="mt-3 text-[11px] leading-relaxed text-warn-500">
                  Electricity is excluded from every scenario because it has not been configured.
                  All net figures above are therefore optimistic by an unknown amount.
                </p>
              ) : null}
            </CardContent>
          </Card>

          <section className="grid gap-3 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Profit under different DERP prices</CardTitle>
                <CardDescription>
                  90-day net profit against the DERP price, holding everything else at base case.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ProfitVsPriceChart
                  data={report.profitVsPriceSeries}
                  currencyLabel="$"
                  emptyReason="Needs a DERP price and a measured emission rate."
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Profit under different emission decay</CardTitle>
                <CardDescription>
                  90-day net profit against how fast emissions fall, at today's price. This is
                  usually the more dangerous variable of the two.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DecaySensitivityChart
                  data={report.sensitivity}
                  currencyLabel="$"
                  emptyReason="Needs a DERP price and a measured emission rate."
                />
              </CardContent>
            </Card>
          </section>

          <p className="mt-4 text-[11px] leading-relaxed text-terminal-500">
            {report.settings.display.currency !== "USD"
              ? `Scenario tables are shown in USD, the pricing currency. Your display currency is ${report.settings.display.currency}: for reference, the base 90-day net is ${fmt.render({ value: available.find((e) => e.key === "BASE")?.result.byHorizon[90].netProfitUsd ?? 0, source: "ESTIMATED", confidence: "LOW", asOf: null, exact: false })}.`
              : "All figures in USD."}
          </p>
        </>
      )}
    </>
  );
}

function AssumptionRow({
  label,
  entries,
  get,
}: {
  label: string;
  entries: { key: ScenarioCase; result: ProjectionResult }[];
  get: (assumptions: ProjectionResult["assumptions"]) => string;
}): React.JSX.Element {
  return (
    <tr>
      <Td className="text-terminal-300">{label}</Td>
      {entries.map((entry) => (
        <Td key={entry.key} className="tabular text-right">
          {get(entry.result.assumptions)}
        </Td>
      ))}
    </tr>
  );
}
