import * as React from "react";
import { buildReport } from "@/lib/analysis/report";
import { makeFormatter } from "@/lib/display";
import { DataQualityBanner } from "@/components/DataQualityBanner";
import { InlineMetric, Metric } from "@/components/Metric";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui/primitives";
import { CumulativeChart, GrossVsNetChart, PaybackChart } from "@/components/charts";
import { isKnown } from "@/lib/domain/provenance";
import { isProjection } from "@/lib/calc/projections";
import { formatNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function ProfitAndLossPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const fmt = makeFormatter(report.settings.display.currency, report.rates);

  const base = report.projections.BASE;
  const paybackSeries = isProjection(base)
    ? base.days
        .filter((d) => d.day % 7 === 0)
        .map((d) => ({
          day: d.day,
          recoveredUsd:
            d.cumulativeNetUsd +
            (isKnown(report.profit.realizedProceedsUsd)
              ? report.profit.realizedProceedsUsd.value
              : 0),
        }))
    : [];

  const grossVsNet = report.cumulativeSeries.slice(-14).map((point, index, array) => {
    const previous = array[index - 1];
    const gross = point.revenueUsd - (previous?.revenueUsd ?? 0);
    const cost = point.costUsd - (previous?.costUsd ?? 0);
    return { date: point.date, gross, net: gross - cost };
  });

  return (
    <>
      <PageHeader
        title="Profit and Loss"
        description="Six accounting concepts kept strictly apart: historical investment, marginal profitability, realised profit, unrealised profit, liquidation value and opportunity cost. Conflating them is how a mining operation convinces itself it is winning."
      />

      <DataQualityBanner issues={report.dataQuality} limit={3} />

      {/* Headline */}
      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Panel>
          <Metric
            label="Total capital deployed"
            metric={fmt.convert(report.profit.totalCapitalDeployedUsd)}
            format={fmt.format}
            size="lg"
            help="NFT acquisition + royalties + marketplace fees + bridge fees + activation fees + historical mining/shift fees + attributable gas + electricity. Everything that has ever left your pocket for this operation."
          />
        </Panel>
        <Panel>
          <Metric
            label="Of which sunk"
            metric={fmt.convert(report.profit.sunkCostsUsd)}
            format={fmt.format}
            help="The part that is irrecoverable: NFT purchases, royalties, bridging and activations. It belongs in ROI and payback but must NEVER influence the decision to keep mining, because stopping does not bring it back."
          />
        </Panel>
        <Panel>
          <Metric
            label="Realised profit"
            metric={fmt.convert(report.profit.realizedProfitUsd)}
            format={fmt.format}
            signed
            help="DERP sale proceeds less the production cost allocated to the DERP sold, less swap fees and gas. This is real money; everything else on this page is an estimate of what could be realised."
          />
        </Panel>
        <Panel>
          <Metric
            label="Unrealised profit"
            metric={fmt.convert(report.profit.unrealizedProfitUsd)}
            format={fmt.format}
            signed
            help="Value of DERP still held, at a slippage-adjusted executable price, less its allocated production cost."
          />
        </Panel>
        <Panel>
          <Metric
            label="NFT liquidation value"
            metric={fmt.convert(report.profit.nftLiquidationUsd)}
            format={fmt.format}
            help="Conservative net proceeds if every NFT were sold: best standing bid where one exists, otherwise the floor ask with a haircut, then less the 5% creator royalty, marketplace fee and gas."
          />
        </Panel>
        <Panel>
          <Metric
            label="Net position"
            metric={fmt.convert(report.profit.netPositionUsd)}
            format={fmt.format}
            size="lg"
            signed
            help="Realised proceeds + executable DERP value + conservative NFT liquidation value − total capital deployed − remaining unpaid costs."
          />
        </Panel>
      </section>

      {/* Rates */}
      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Panel>
          <Metric
            label="Net profit / day"
            metric={fmt.convert(report.profit.netProfitPerDayUsd)}
            format={fmt.format}
            signed
            help="Gross mining revenue per day less marginal running costs. Excludes sunk costs by design."
          />
        </Panel>
        <Panel>
          <Metric
            label="Net profit / miner / day"
            metric={fmt.convert(report.profit.netProfitPerMinerPerDayUsd)}
            format={fmt.format}
            signed
            help="Daily net profit divided by the number of seats actually mining."
          />
        </Panel>
        <Panel>
          <Metric
            label="Net profit / miner-hour"
            metric={fmt.convert(report.profit.netProfitPerMinerHourUsd)}
            format={fmt.format}
            signed
            help="Net profit per active miner-hour. This is the figure that prices downtime — including the downtime an anchor transfer would cause."
          />
        </Panel>
        <Panel>
          <Metric
            label="Return on deployed capital"
            metric={report.profit.returnOnDeployedCapital}
            format={(v) => `${(v * 100).toFixed(1)}%`}
            signed
            help="Net position as a fraction of everything deployed. Positive means the operation is ahead overall, not merely ahead on the day."
          />
        </Panel>
      </section>

      {/* Annualised warning */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Annualised return</CardTitle>
          <CardDescription>
            {report.profit.annualizedReturnReliable
              ? "Based on at least 90 days of history."
              : "UNRELIABLE. Extrapolated from a very short sample. A few days of data compounded to a year produces a meaningless number — it is shown only because you asked for it, and it should not drive a decision."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4">
          <Metric
            label="Annualised"
            metric={report.profit.annualizedReturn}
            format={(v) => `${(v * 100).toFixed(0)}%`}
            size="lg"
            signed
            help="Return on deployed capital compounded to a yearly rate. Reliable only with a long sample."
          />
          {!report.profit.annualizedReturnReliable ? (
            <Badge tone="bad">Do not act on this figure</Badge>
          ) : (
            <Badge tone="good">Sample long enough to be meaningful</Badge>
          )}
        </CardContent>
      </Card>

      {/* Cost breakdown */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Where the capital went</CardTitle>
          <CardDescription>
            {report.profit.unpricedCostCount > 0
              ? `${report.profit.unpricedCostCount} cost line(s) had no resolvable historical price and are EXCLUDED from these totals — the true investment is higher than shown.`
              : "All cost lines were priced at the time they were incurred."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.profit.costsByCategory.length === 0 ? (
            <p className="text-[11px] text-terminal-500">
              No costs recorded yet. Ingest chain data to populate this.
            </p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Category</Th>
                  <Th>Sunk?</Th>
                  <Th className="text-right">Total</Th>
                </tr>
              </thead>
              <tbody>
                {report.profit.costsByCategory.map((row) => (
                  <tr key={row.category}>
                    <Td className="text-terminal-200">{row.label}</Td>
                    <Td>
                      {["NFT_PURCHASE", "NFT_MINT", "SEAT_ACTIVATION", "PANEL_CREATION", "CREATOR_ROYALTY", "MARKETPLACE_FEE", "BRIDGE_MINEBOY_TO_PITBOY", "BRIDGE_PITBOY_TO_MINEBOY", "SHADOW_CREATION"].includes(
                        row.category,
                      ) ? (
                        <Badge tone="neutral">Sunk</Badge>
                      ) : (
                        <Badge tone="info">Marginal</Badge>
                      )}
                    </Td>
                    <Td className="text-right">
                      <InlineMetric metric={fmt.convert(row.usd)} format={fmt.format} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Break-even */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Break-even</CardTitle>
          <CardDescription>{report.breakEven.explanation}</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Metric
            label="Marginal break-even price"
            metric={report.breakEven.marginalBreakEvenPriceUsd}
            format={(v) => `$${v.toPrecision(4)}`}
            help="DERP price at which a day of mining exactly covers its running costs. Sunk costs excluded."
          />
          <Metric
            label="Full-recovery price"
            metric={report.breakEven.fullRecoveryBreakEvenPriceUsd}
            format={(v) => `$${v.toPrecision(4)}`}
            help="DERP price at which the operation also repays everything ever deployed, within the recovery horizon."
          />
          <Metric
            label="Break-even emission"
            metric={report.breakEven.marginalBreakEvenEmissionPerDay}
            format={(v) => `${formatNumber(v, 0)} DERP/day`}
            help="DERP per day needed at today's price to cover running costs."
          />
          <Metric
            label="Full-recovery emission"
            metric={report.breakEven.fullRecoveryEmissionPerDay}
            format={(v) => `${formatNumber(v, 0)} DERP/day`}
            help="DERP per day needed at today's price to also repay deployed capital within the horizon."
          />
          <Metric
            label="Price cushion"
            metric={report.breakEven.priceCushion}
            format={(v) => `${(v * 100).toFixed(1)}%`}
            signed
            help="How far DERP can fall before mining an already-activated seat stops covering its running costs."
          />
        </CardContent>
      </Card>

      {/* Charts */}
      <section className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Cumulative costs and revenue</CardTitle>
          </CardHeader>
          <CardContent>
            <CumulativeChart
              data={report.cumulativeSeries}
              currencyLabel="$"
              emptyReason="Needs ingested transactions with resolvable historical prices."
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Gross versus net mining revenue</CardTitle>
            <CardDescription>
              The gap is what shift fees, gas and electricity take out of the headline number.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <GrossVsNetChart
              data={grossVsNet}
              currencyLabel="$"
              emptyReason="Needs at least a few days of ingested rewards and costs."
            />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Current and projected payback</CardTitle>
            <CardDescription>
              Base-case projection of cumulative recovery against capital deployed. The base case
              already includes emission decay — assuming a flat rate is the classic mistake.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PaybackChart
              data={paybackSeries}
              currencyLabel="$"
              capitalUsd={
                isKnown(report.profit.totalCapitalDeployedUsd)
                  ? report.profit.totalCapitalDeployedUsd.value
                  : null
              }
              emptyReason="A projection needs a measured emission rate and a DERP price. Both are currently unavailable."
            />
          </CardContent>
        </Card>
      </section>

      {report.profit.warnings.length > 0 ? (
        <Card className="mt-4 border-warn-500/40">
          <CardHeader>
            <CardTitle>Caveats on these figures</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1">
              {report.profit.warnings.map((warning, index) => (
                <li key={index} className="text-[11px] leading-relaxed text-warn-500">
                  • {warning}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}

function Panel({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Card>
      <CardContent className="pt-4">{children}</CardContent>
    </Card>
  );
}
