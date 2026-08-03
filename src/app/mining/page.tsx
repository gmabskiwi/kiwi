import * as React from "react";
import { buildReport } from "@/lib/analysis/report";
import { DataQualityBanner } from "@/components/DataQualityBanner";
import { InlineMetric, Metric } from "@/components/Metric";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  InfoTip,
  PageHeader,
  Table,
  Td,
  Th,
  type BadgeTone,
} from "@/components/ui/primitives";
import { EmissionChart, PerSeatChart } from "@/components/charts";
import { SnapshotForm } from "@/components/SnapshotForm";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { unavailable } from "@/lib/domain/provenance";

export const dynamic = "force-dynamic";

const TREND_TONE: Record<string, BadgeTone> = {
  CRITICAL: "bad",
  WARNING: "warn",
  INFO: "info",
};

export default async function MiningPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const latest = report.latestSnapshot;

  const perSeatSeries = report.dailyEmission.map((point) => ({
    date: point.date,
    derpPerSeat:
      latest && latest.miningMiners > 0 ? point.derp / latest.miningMiners : point.derp,
  }));

  return (
    <>
      <PageHeader
        title="Mining"
        description="How much DERP is actually being produced, per miner, per shift, per hour and per day — measured from on-chain reward events and from differences between dashboard snapshots, kept clearly apart."
      />

      <DataQualityBanner issues={report.dataQuality} limit={3} />

      {/* Emission windows */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Emission rate by window</CardTitle>
          <CardDescription>
            Measured from actual DERP reward events. A window containing fewer than two reward
            events cannot establish a rate — one print tells you an amount, not a frequency — so
            those rates are reported as unavailable instead of being extrapolated.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <thead>
              <tr>
                <Th>Window</Th>
                <Th>Reward events</Th>
                <Th>Hours observed</Th>
                <Th>DERP emitted</Th>
                <Th>DERP / hour</Th>
                <Th>DERP / day</Th>
                <Th>DERP / seat / day</Th>
              </tr>
            </thead>
            <tbody>
              {report.emissions.map((window) => (
                <tr key={window.key}>
                  <Td className="font-medium text-terminal-200">{window.label}</Td>
                  <Td className="tabular">{window.eventCount}</Td>
                  <Td className="tabular">{window.coveredHours.toFixed(1)}</Td>
                  <Td>
                    <InlineMetric metric={window.derp} format={(v) => formatNumber(v, 0)} />
                  </Td>
                  <Td>
                    <InlineMetric metric={window.derpPerHour} format={(v) => formatNumber(v, 1)} />
                  </Td>
                  <Td>
                    <InlineMetric metric={window.derpPerDay} format={(v) => formatNumber(v, 0)} />
                  </Td>
                  <Td>
                    <InlineMetric
                      metric={window.derpPerSeatPerDay}
                      format={(v) => formatNumber(v, 1)}
                    />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </CardContent>
      </Card>

      <div className="mb-4 grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>DERP emitted over time</CardTitle>
          </CardHeader>
          <CardContent>
            <EmissionChart
              data={report.dailyEmission}
              emptyReason="No reward events ingested. Load the wallet history and verify the DERP contract to populate this."
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>DERP per seat per day</CardTitle>
            <CardDescription>
              Falling per-seat yield is the earliest signal that competition or mine depletion is
              eroding the operation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PerSeatChart
              data={perSeatSeries}
              emptyReason="Needs reward events and a snapshot recording how many seats were mining."
            />
          </CardContent>
        </Card>
      </div>

      {/* Rolling stats */}
      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card>
          <CardContent className="pt-4">
            <Metric
              label="EWMA daily emission"
              metric={
                report.emissionEwma !== null
                  ? {
                      value: report.emissionEwma,
                      source: "ESTIMATED",
                      confidence: "MEDIUM",
                      asOf: report.generatedAt,
                      exact: false,
                      note: "Exponentially weighted moving average of daily emissions, weighting recent days most heavily.",
                    }
                  : unavailable<number>("Not enough daily emission history to compute an average.")
              }
              format={(v) => `${formatNumber(v, 0)} DERP`}
              help="An exponentially weighted moving average responds faster to a change in emission rate than a simple mean, which makes it the better input to a forward-looking decision."
            />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <Metric
              label="Total ticks"
              metric={
                latest
                  ? {
                      value: Number(latest.totalTicks),
                      source: "DASHBOARD",
                      confidence: "HIGH",
                      asOf: latest.takenAt,
                      exact: true,
                      note: "Read from the dashboard; ticks cannot be reconstructed from chain history.",
                    }
                  : unavailable<number>("No dashboard snapshot recorded.")
              }
              format={(v) => formatNumber(v, 0)}
              help="Cumulative proof-of-work ticks reported by the dashboard. This is browser state, not chain state, which is why snapshots exist."
            />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <Metric
              label="Combined hash rate"
              metric={
                latest
                  ? {
                      value: latest.hashRate,
                      source: "DASHBOARD",
                      confidence: "HIGH",
                      asOf: latest.takenAt,
                      exact: true,
                    }
                  : unavailable<number>("No dashboard snapshot recorded.")
              }
              format={(v) => `${formatNumber(v, 0)} H/s`}
              help="Combined hash rate across all mining seats, as displayed by the dashboard."
            />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <Metric
              label="Shifts completed"
              metric={
                latest
                  ? {
                      value: latest.totalShifts,
                      source: "DASHBOARD",
                      confidence: "HIGH",
                      asOf: latest.takenAt,
                      exact: true,
                    }
                  : unavailable<number>("No dashboard snapshot recorded.")
              }
              format={(v) => formatNumber(v, 0)}
              help="Total shifts completed. Combined with DERP emitted between snapshots, this gives profit per shift."
            />
          </CardContent>
        </Card>
      </section>

      {/* Trends */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>
            Detected trends
            <InfoTip text="The app actively looks for reasons today's rate will not continue: lengthening gaps between prints, falling reward sizes, downtime, mine depletion and changes in seat count." />
          </CardTitle>
        </CardHeader>
        <CardContent>
          {report.emissionTrends.length === 0 ? (
            <p className="text-[11px] text-terminal-500">
              No trends detected yet. Detection needs several reward events and at least two
              dashboard snapshots.
            </p>
          ) : (
            <ul className="space-y-2">
              {report.emissionTrends.map((trend, index) => (
                <li key={index} className="flex gap-2">
                  <Badge tone={TREND_TONE[trend.severity] ?? "info"}>
                    {trend.code.replace(/_/g, " ")}
                  </Badge>
                  <span className="text-[11px] leading-relaxed text-terminal-300">
                    {trend.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Snapshot deltas */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Between snapshots</CardTitle>
          <CardDescription>
            Ticks, shifts, hash rate and mine balances only exist in the dashboard. Differencing
            consecutive snapshots is the only way to measure them over time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.snapshotDeltas.length === 0 ? (
            <EmptyState
              title="Only one snapshot exists"
              body="Add a second snapshot below to unlock tick rate, shifts completed, active miner-hours, DERP per miner-hour, DERP per shift and mine depletion."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Period</Th>
                  <Th>Hours</Th>
                  <Th>Ticks gained</Th>
                  <Th>Ticks/sec</Th>
                  <Th>Shifts</Th>
                  <Th>Miner-hours</Th>
                  <Th>DERP emitted</Th>
                  <Th>DERP/miner-hour</Th>
                  <Th>DERP/shift</Th>
                  <Th>PitBoy mine drop</Th>
                  <Th>Our share</Th>
                </tr>
              </thead>
              <tbody>
                {report.snapshotDeltas.map((delta, index) => (
                  <tr key={index}>
                    <Td className="whitespace-nowrap text-terminal-300">
                      {formatDateTime(delta.fromAt)} → {formatDateTime(delta.toAt)}
                    </Td>
                    <Td className="tabular">{delta.hours.toFixed(1)}</Td>
                    <Td>
                      <InlineMetric metric={delta.ticksGained} format={(v) => formatNumber(v, 0)} />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={delta.ticksPerSecond}
                        format={(v) => formatNumber(v, 1)}
                      />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={delta.shiftsCompleted}
                        format={(v) => formatNumber(v, 0)}
                      />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={delta.activeMinerHours}
                        format={(v) => formatNumber(v, 1)}
                      />
                    </Td>
                    <Td>
                      <InlineMetric metric={delta.derpEmitted} format={(v) => formatNumber(v, 0)} />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={delta.derpPerMinerHour}
                        format={(v) => formatNumber(v, 2)}
                      />
                    </Td>
                    <Td>
                      <InlineMetric metric={delta.derpPerShift} format={(v) => formatNumber(v, 1)} />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={delta.pitBoyMineDelta}
                        format={(v) => formatNumber(v, 0)}
                      />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={delta.shareOfMineDepletion}
                        format={(v) => `${(v * 100).toFixed(3)}%`}
                      />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>

      <SnapshotForm
        latest={
          latest
            ? {
                ownedMiners: report.snapshots.length > 0 ? latest.activatedMiners : 9,
                activatedMiners: latest.activatedMiners,
                miningMiners: latest.miningMiners,
                totalTicks: latest.totalTicks.toString(),
                hashRate: latest.hashRate,
                totalShifts: latest.totalShifts,
              }
            : null
        }
      />
    </>
  );
}
