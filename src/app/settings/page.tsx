import * as React from "react";
import { buildReport } from "@/lib/analysis/report";
import {
  AccountingForm,
  ElectricityForm,
  MarketForm,
  OverrideForm,
} from "@/components/SettingsForms";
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
  type BadgeTone,
} from "@/components/ui/primitives";
import { DATA_SOURCE_LABELS } from "@/lib/domain/enums";
import { formatDateTime, formatRelative } from "@/lib/utils";
import { isKnown } from "@/lib/domain/provenance";

export const dynamic = "force-dynamic";

const SEVERITY_TONE: Record<string, BadgeTone> = {
  CRITICAL: "bad",
  WARNING: "warn",
  INFO: "info",
};

export default async function SettingsPage(): Promise<React.JSX.Element> {
  const report = await buildReport();

  const feeds = [
    { name: "ETH / USD", metric: report.rates.ethUsd },
    { name: "APE / USD", metric: report.rates.apeUsd },
    { name: "GBP / USD", metric: report.rates.gbpUsd },
    { name: "DERP / USD", metric: report.rates.derpUsd },
    { name: "DERP pool liquidity", metric: report.derp.liquidityUsd },
    { name: "PitBoys floor", metric: report.nftMarket.floorNative },
    { name: "PitBoys best offer", metric: report.nftMarket.bestOfferNative },
  ];

  return (
    <>
      <PageHeader
        title="Settings & Data Quality"
        description="Everything the application knows it does not know, plus the assumptions you can change. Missing data is always reported here rather than filled in with a plausible-looking number."
      />

      {/* Data quality */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Unresolved data-quality issues</CardTitle>
          <CardDescription>
            Each of these degrades the figures elsewhere in the app in a specific, stated way.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.dataQuality.length === 0 ? (
            <p className="text-[11px] text-good-500">
              No unresolved issues. Every figure in the app has the inputs it needs.
            </p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Severity</Th>
                  <Th>Code</Th>
                  <Th>What it means</Th>
                  <Th>Detected</Th>
                </tr>
              </thead>
              <tbody>
                {report.dataQuality.map((issue, index) => (
                  <tr key={index}>
                    <Td>
                      <Badge tone={SEVERITY_TONE[issue.severity] ?? "warn"}>{issue.severity}</Badge>
                    </Td>
                    <Td className="tabular text-terminal-300">{issue.code.replace(/_/g, " ")}</Td>
                    <Td className="max-w-2xl text-terminal-300">{issue.message}</Td>
                    <Td className="whitespace-nowrap text-terminal-500">
                      {formatRelative(issue.detectedAt)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Feed status */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Price and market feeds</CardTitle>
          <CardDescription>
            Providers are tried in order and the first success wins. When they all fail the value is
            marked unavailable — it is never replaced with zero. A manual override is the only
            fallback, and it is labelled as such wherever it appears.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <thead>
              <tr>
                <Th>Feed</Th>
                <Th>Status</Th>
                <Th>Value</Th>
                <Th>Source</Th>
                <Th>Confidence</Th>
                <Th>Provider</Th>
                <Th>As of</Th>
                <Th>Note</Th>
              </tr>
            </thead>
            <tbody>
              {feeds.map((feed) => (
                <tr key={feed.name}>
                  <Td className="text-terminal-200">{feed.name}</Td>
                  <Td>
                    <Badge tone={isKnown(feed.metric) ? "good" : "bad"}>
                      {isKnown(feed.metric) ? "Available" : "Unavailable"}
                    </Badge>
                  </Td>
                  <Td className="tabular">
                    {isKnown(feed.metric) ? feed.metric.value.toPrecision(6) : "—"}
                  </Td>
                  <Td className="text-terminal-400">{DATA_SOURCE_LABELS[feed.metric.source]}</Td>
                  <Td className="text-terminal-400">{feed.metric.confidence}</Td>
                  <Td className="text-terminal-400">{feed.metric.provider ?? "—"}</Td>
                  <Td className="whitespace-nowrap text-terminal-500">
                    {feed.metric.asOf ? formatRelative(feed.metric.asOf) : "—"}
                  </Td>
                  <Td className="max-w-md text-[10px] text-terminal-500">
                    {feed.metric.note ?? ""}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </CardContent>
      </Card>

      {/* Ingest history */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Ingestion history</CardTitle>
          <CardDescription>
            Server-side caching, retry with exponential backoff, rate-limit handling and provider
            fallback mean a page load does not re-fetch the chain. Use “Refresh chain data” in the
            sidebar to force a fresh pass.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.lastIngest.length === 0 ? (
            <p className="text-[11px] text-warn-500">
              No ingestion has ever run. Until one does, costs, emissions and profit are unknown.
            </p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Chain</Th>
                  <Th>Status</Th>
                  <Th>Transactions</Th>
                  <Th>Finished</Th>
                </tr>
              </thead>
              <tbody>
                {report.lastIngest.map((run, index) => (
                  <tr key={index}>
                    <Td className="text-terminal-200">
                      {run.chainId === 33139 ? "ApeChain (33139)" : "Robinhood Chain (4663)"}
                    </Td>
                    <Td>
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
                    </Td>
                    <Td className="tabular">{run.txCount}</Td>
                    <Td className="whitespace-nowrap text-terminal-500">
                      {formatDateTime(run.finishedAt)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Forms */}
      <div className="space-y-4">
        <ElectricityForm settings={report.settings.electricity} />
        <MarketForm settings={report.settings.market} />
        <AccountingForm
          settings={report.settings.accounting}
          display={report.settings.display}
          wallet={report.settings.wallet}
        />
        <OverrideForm />
      </div>

      {/* Security statement */}
      <Card className="mt-4 border-good-500/40">
        <CardHeader>
          <CardTitle className="text-good-500">Security</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-1 text-[11px] leading-relaxed text-terminal-300">
            <li>• Read-only. There is no transaction execution anywhere in this version.</li>
            <li>
              • Never asks for a seed phrase, private key, recovery phrase, wallet signature, wallet
              connection or transaction approval.
            </li>
            <li>• Uses only public blockchain data and assumptions you enter yourself.</li>
            <li>
              • All provider API keys are read server-side in route handlers and are never exposed
              to the browser.
            </li>
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
