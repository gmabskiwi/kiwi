import * as React from "react";
import { buildReport } from "@/lib/analysis/report";
import { makeFormatter } from "@/lib/display";
import { DataQualityBanner } from "@/components/DataQualityBanner";
import { InlineMetric } from "@/components/Metric";
import { ClassificationEditor } from "@/components/ClassificationEditor";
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
  type BadgeTone,
} from "@/components/ui/primitives";
import { TX_CATEGORY_LABELS } from "@/lib/domain/enums";
import { txExplorerUrl } from "@/lib/config/chains";
import { formatDateTime, shortAddress } from "@/lib/utils";

export const dynamic = "force-dynamic";

const CONFIDENCE_TONE: Record<string, BadgeTone> = {
  HIGH: "good",
  MEDIUM: "warn",
  LOW: "bad",
};

const ACTOR_TONE: Record<string, BadgeTone> = {
  MAIN: "neutral",
  SHADOW: "ore",
  DELEGATE: "info",
  GAS_TANK: "warn",
};

export default async function TransactionsPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const fmt = makeFormatter(report.settings.display.currency, report.rates);

  const sorted = [...report.transactions].sort(
    (a, b) => b.timestamp.getTime() - a.timestamp.getTime(),
  );

  const byActor = {
    main: sorted.filter((t) => t.actorRole === "MAIN").length,
    shadow: sorted.filter((t) => t.actorRole === "SHADOW" || t.actorRole === "DELEGATE").length,
  };
  const unclassified = sorted.filter(
    (t) => t.effectiveCategory === "UNCLASSIFIED_STONKPIT",
  ).length;

  return (
    <>
      <PageHeader
        title="Transactions"
        description="Every relevant transaction, with the reason it was classified as it was. Corrections write an override — the raw chain record and the classifier's own verdict are never altered."
      />

      <DataQualityBanner issues={report.dataQuality} limit={2} />

      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Transactions" value={sorted.length.toString()} />
        <Stat label="Main wallet" value={byActor.main.toString()} />
        <Stat
          label="Shadow / delegate"
          value={byActor.shadow.toString()}
          hint="Activity submitted by a linked address rather than the main wallet, kept separately labelled."
        />
        <Stat
          label="Needing review"
          value={unclassified.toString()}
          tone={unclassified > 0 ? "warn" : "good"}
          hint="Touch a StonkPit contract but did not match any rule. They are excluded from totals until corrected."
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Classified transactions</CardTitle>
          <CardDescription>
            Classification is structural first: what moved, from where, to where, and the
            evidence-backed purpose of the counterparty contract. Method names only ever
            corroborate — they never decide a category on their own.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sorted.length === 0 ? (
            <EmptyState
              title="No transactions ingested"
              body="Press “Refresh chain data” in the sidebar to load this wallet's history from Robinhood Chain and ApeChain."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Chain</Th>
                  <Th>Actor</Th>
                  <Th>Method</Th>
                  <Th>Category</Th>
                  <Th>Why</Th>
                  <Th>Gas</Th>
                  <Th>Correct it</Th>
                  <Th>Tx</Th>
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, 300).map((tx) => (
                  <tr key={tx.id} className={!tx.success ? "opacity-60" : undefined}>
                    <Td className="whitespace-nowrap text-terminal-400">
                      {formatDateTime(tx.timestamp)}
                    </Td>
                    <Td className="text-terminal-400">
                      {tx.chainId === 33139 ? "ApeChain" : "Robinhood"}
                    </Td>
                    <Td>
                      <Badge tone={ACTOR_TONE[tx.actorRole] ?? "neutral"}>{tx.actorRole}</Badge>
                    </Td>
                    <Td className="tabular text-terminal-300">{tx.method ?? "—"}</Td>
                    <Td>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium text-terminal-100">
                          {TX_CATEGORY_LABELS[tx.effectiveCategory] ?? tx.effectiveCategory}
                        </span>
                        <div className="flex gap-1">
                          <Badge tone={CONFIDENCE_TONE[tx.confidence] ?? "warn"}>
                            {tx.confidence}
                          </Badge>
                          {tx.isManual ? <Badge tone="ore">Corrected</Badge> : null}
                          {!tx.success ? <Badge tone="bad">Reverted</Badge> : null}
                        </div>
                      </div>
                    </Td>
                    <Td className="max-w-sm">
                      <p className="text-terminal-300">{tx.explanation}</p>
                      {tx.signals.length > 0 ? (
                        <ul className="mt-1 space-y-0.5">
                          {tx.signals.slice(0, 4).map((signal, index) => (
                            <li key={index} className="text-[10px] text-terminal-500">
                              · {signal.detail}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {tx.transfers.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {tx.transfers.slice(0, 4).map((transfer, index) => (
                            <Badge key={index} tone="neutral">
                              {transfer.standard}
                              {transfer.tokenId ? ` #${transfer.tokenId}` : ""}
                              {transfer.tokenSymbol ? ` ${transfer.tokenSymbol}` : ""}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                    </Td>
                    <Td>
                      <InlineMetric metric={fmt.convert(tx.gasUsd)} format={fmt.format} />
                      <div className="tabular text-[10px] text-terminal-500">
                        {(Number(tx.gasCostWei) / 1e18).toFixed(6)} {tx.gasTokenSymbol}
                      </div>
                    </Td>
                    <Td>
                      <ClassificationEditor
                        transactionId={tx.id}
                        automatic={tx.category}
                        manual={tx.isManual ? tx.effectiveCategory : null}
                      />
                    </Td>
                    <Td>
                      <a
                        href={txExplorerUrl(tx.chainId, tx.hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="tabular text-ore-500 underline underline-offset-2"
                      >
                        {shortAddress(tx.hash)}
                      </a>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {sorted.length > 300 ? (
            <p className="mt-2 text-[10px] text-terminal-500">
              Showing the 300 most recent of {sorted.length} transactions.
            </p>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}

function Stat({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: BadgeTone;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="text-[10px] uppercase tracking-wider text-terminal-500">{label}</div>
        <div
          className={`tabular text-xl font-semibold ${
            tone === "warn" ? "text-warn-500" : tone === "good" ? "text-good-500" : "text-terminal-100"
          }`}
        >
          {value}
        </div>
        {hint ? <p className="mt-1 text-[10px] leading-relaxed text-terminal-500">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}
