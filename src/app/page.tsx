import * as React from "react";
import Link from "next/link";
import { buildReport } from "@/lib/analysis/report";
import { makeFormatter } from "@/lib/display";
import { Metric } from "@/components/Metric";
import { DataQualityBanner } from "@/components/DataQualityBanner";
import { RecommendationCard } from "@/components/RecommendationCard";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
} from "@/components/ui/primitives";
import { CumulativeChart, EmissionChart } from "@/components/charts";
import { estimated, unavailable } from "@/lib/domain/provenance";
import { formatNumber, formatRelative, shortAddress } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function OverviewPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const fmt = makeFormatter(report.settings.display.currency, report.rates);
  const money = (usd: number): string => fmt.render(estimated(usd, "MEDIUM"));

  const hasData = report.transactions.length > 0;
  const primary = report.recommendations.primary;

  return (
    <>
      <PageHeader
        title="Overview"
        description={`Read-only analysis of the StonkPit DERP mining operation run from ${shortAddress(report.wallet)}. Every figure states its source and confidence; nothing missing is shown as zero.`}
      >
        <div className="text-right text-[10px] text-terminal-500">
          <div>Generated {formatRelative(report.generatedAt)}</div>
          <div className="tabular">
            Display currency: {report.settings.display.currency}
          </div>
        </div>
      </PageHeader>

      <DataQualityBanner issues={report.dataQuality} />

      {!hasData ? (
        <div className="mb-4">
          <EmptyState
            title="No blockchain data has been ingested yet"
            body="Press “Refresh chain data” in the sidebar to load this wallet's full history from Robinhood Chain and ApeChain. Until then the figures below are unavailable rather than zero — the app will not invent numbers it has not measured."
          />
        </div>
      ) : null}

      {/* Headline recommendation */}
      <section className="mb-5">
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-terminal-400">
          Current recommendation
        </h2>
        {primary ? (
          <RecommendationCard recommendation={primary} formatMoney={money} primary />
        ) : (
          <EmptyState
            title="No recommendation can be made yet"
            body="The recommendation engine needs measured emissions, a verified DERP price and the recurring cost of mining. Ingest chain data and confirm the DERP token in Settings, then check back."
          />
        )}
      </section>

      {/* Key metrics */}
      <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <MetricCard>
          <Metric
            label="Total capital deployed"
            metric={fmt.convert(report.profit.totalCapitalDeployedUsd)}
            format={fmt.format}
            size="lg"
            help="Everything ever spent on this operation: NFT purchases, royalties, marketplace fees, bridging, activations, shift/mining fees and gas. Costs with no historical price are excluded and counted in the warnings, never treated as zero."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Current position value"
            metric={fmt.convert(report.profit.netPositionUsd)}
            format={fmt.format}
            size="lg"
            signed
            help="Realised proceeds plus the executable value of DERP held plus a conservative NFT liquidation value, less all capital deployed and any unpaid costs. This is what you would be up or down if you exited today."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Realised profit"
            metric={fmt.convert(report.profit.realizedProfitUsd)}
            format={fmt.format}
            size="lg"
            signed
            help="Cash actually banked: DERP sale proceeds less the production cost allocated to the DERP sold, less swap fees and gas. Unsold DERP does not count here."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Unrealised profit"
            metric={fmt.convert(report.profit.unrealizedProfitUsd)}
            format={fmt.format}
            size="lg"
            signed
            help="Paper profit on the DERP still held, valued at a slippage-adjusted price you could actually get — not at the naive spot price times balance."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="DERP balance"
            metric={
              report.derp.verified
                ? estimated(report.derp.balance, "HIGH", "Net of all inbound and outbound DERP transfers.")
                : unavailable<number>(
                    "The DERP token contract has not been verified against this wallet's reward history, so no balance is attributed. Confirm it in Settings.",
                  )
            }
            format={(v) => `${formatNumber(v, 0)} DERP`}
            size="lg"
            help="DERP currently held, summed from verified on-chain transfers. Shown as unavailable until the DERP contract itself is verified, because valuing a spoof token would be worse than showing nothing."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Daily emission estimate"
            metric={
              report.emissions.find((e) => e.key === "24h")?.derpPerDay ??
              unavailable<number>("No emission window available.")
            }
            format={(v) => `${formatNumber(v, 0)} DERP/day`}
            help="DERP produced per day, measured from actual reward events in the last 24 hours. A window with fewer than two reward events cannot establish a rate and is reported as unavailable."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Daily net profit"
            metric={fmt.convert(report.profit.netProfitPerDayUsd)}
            format={fmt.format}
            signed
            help="Gross mining revenue per day less the marginal cost of running: shift fees, gas and electricity. Sunk NFT and activation costs are correctly excluded — they cannot be undone by stopping."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Break-even DERP price"
            metric={report.breakEven.marginalBreakEvenPriceUsd}
            format={(v) => `$${v.toPrecision(4)}`}
            help="The DERP price at which one day of mining exactly covers its running costs. Below this, mining an already-activated seat loses money every day. Quoted in USD because that is the pricing currency."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Capital recovered"
            metric={report.payback.recoveredFraction}
            format={(v) => `${(v * 100).toFixed(1)}%`}
            help="Share of deployed capital already turned back into cash through DERP sales. Holding unsold DERP is not recovery — it is still exposed."
          />
        </MetricCard>

        <MetricCard>
          <Metric
            label="Days to full payback"
            metric={report.payback.daysToRecover}
            format={(v) => `${formatNumber(v, 0)} days`}
            help="How long until the remaining capital is recovered, if today's net profit continued unchanged. It will not — emissions decay — so treat this as a best case."
          />
        </MetricCard>
      </section>

      {/* Status strip */}
      <section className="mb-5 grid gap-3 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Operation status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-[11px]">
            <Row label="Active miners">
              <span className="tabular text-terminal-100">
                {report.latestSnapshot?.miningMiners ?? "—"} mining ·{" "}
                {report.latestSnapshot?.activatedMiners ?? "—"} activated
              </span>
            </Row>
            <Row label="NFTs tracked">
              <span className="tabular text-terminal-100">{report.nfts.length}</span>
            </Row>
            <Row label="Anchor">
              <span className="flex items-center gap-1">
                <span className="tabular text-terminal-100">
                  {report.nfts.find((n) => n.isAnchor)?.displayName ?? "#2732"}
                </span>
                <Badge tone="bad">Do not transfer</Badge>
              </span>
            </Row>
            <Row label="DERP contract">
              {report.derp.verified ? (
                <Badge tone="good">Verified</Badge>
              ) : (
                <Badge tone="bad">Unverified</Badge>
              )}
            </Row>
            <Row label="Linked shadow/delegates">
              <span className="tabular text-terminal-100">{report.linkedAccounts.length}</span>
            </Row>
            <p className="border-t border-terminal-800 pt-2 text-[10px] leading-relaxed text-warn-500">
              Transferring anchor #2732 may deactivate all paid seats. They reactivate only if the
              anchor returns.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Data freshness</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-[11px]">
            {report.lastIngest.length === 0 ? (
              <p className="text-terminal-500">
                No ingestion has ever run. Use “Refresh chain data” in the sidebar.
              </p>
            ) : (
              report.lastIngest.slice(0, 4).map((run, index) => (
                <Row key={index} label={run.chainId === 4663 ? "Robinhood Chain" : "ApeChain"}>
                  <span className="flex items-center gap-1">
                    <Badge
                      tone={
                        run.status === "SUCCESS"
                          ? "good"
                          : run.status === "PARTIAL"
                            ? "warn"
                            : "bad"
                      }
                    >
                      {run.status}
                    </Badge>
                    <span className="tabular text-terminal-400">
                      {run.txCount} txs · {formatRelative(run.finishedAt)}
                    </span>
                  </span>
                </Row>
              ))
            )}
            <Row label="DERP price source">
              <span className="text-terminal-400">{report.derp.priceProvider ?? "unavailable"}</span>
            </Row>
            <Row label="Snapshots recorded">
              <span className="tabular text-terminal-100">{report.snapshots.length}</span>
            </Row>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Value in every currency</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-[11px]">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-terminal-500">
                Net position
              </div>
              <div className="tabular text-terminal-100">
                {fmt.equivalents(report.profit.netPositionUsd)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-terminal-500">
                Capital deployed
              </div>
              <div className="tabular text-terminal-100">
                {fmt.equivalents(report.profit.totalCapitalDeployedUsd)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-terminal-500">
                DERP inventory (executable)
              </div>
              <div className="tabular text-terminal-100">
                {fmt.equivalents(report.derp.executableProceedsUsd)}
              </div>
            </div>
            <p className="border-t border-terminal-800 pt-2 text-[10px] leading-relaxed text-terminal-500">
              Currencies shown only where a live rate was available. A missing rate is omitted, not
              approximated.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Charts */}
      <section className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>DERP emitted over time</CardTitle>
          </CardHeader>
          <CardContent>
            <EmissionChart
              data={report.dailyEmission}
              emptyReason="No DERP reward events have been ingested yet. Once the wallet history is loaded and the DERP contract is verified, daily emissions appear here."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Cumulative costs and revenue</CardTitle>
          </CardHeader>
          <CardContent>
            <CumulativeChart
              data={report.cumulativeSeries}
              currencyLabel="$"
              emptyReason="Needs ingested transactions with resolvable historical prices. Costs that could not be priced are excluded rather than plotted as zero."
            />
          </CardContent>
        </Card>
      </section>

      <p className="mt-5 text-[10px] leading-relaxed text-terminal-600">
        This is decision support, not financial advice. No price prediction here is a fact — see{" "}
        <Link href="/scenarios" className="text-ore-500 underline underline-offset-2">
          Scenarios
        </Link>{" "}
        for the range of outcomes, and{" "}
        <Link href="/settings" className="text-ore-500 underline underline-offset-2">
          Settings &amp; Data Quality
        </Link>{" "}
        for everything the app does not know.
      </p>
    </>
  );
}

function MetricCard({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Card>
      <CardContent className="pt-4">{children}</CardContent>
    </Card>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-terminal-500">{label}</span>
      {children}
    </div>
  );
}
