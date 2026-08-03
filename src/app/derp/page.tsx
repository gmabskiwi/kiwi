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
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui/primitives";
import { estimated, isKnown, unavailable } from "@/lib/domain/provenance";
import { formatNumber } from "@/lib/utils";
import { tokenExplorerUrl, ROBINHOOD_CHAIN_ID } from "@/lib/config/chains";

export const dynamic = "force-dynamic";

export default async function DerpPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const fmt = makeFormatter(report.settings.display.currency, report.rates);

  return (
    <>
      <PageHeader
        title="DERP Inventory"
        description="What the DERP is worth if you actually sell it — not balance × spot price. Every quote here is adjusted for the price impact of the size being sold."
      />

      <DataQualityBanner issues={report.dataQuality} limit={2} />

      {/* Contract verification */}
      <Card
        className={`mb-4 ${report.derp.verified ? "border-good-500/40" : "border-bad-500/50 bg-bad-500/5"}`}
      >
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>DERP token contract</CardTitle>
            <Badge tone={report.derp.verified ? "good" : "bad"}>
              {report.derp.verified ? "Verified" : "Not verified"}
            </Badge>
          </div>
          <CardDescription>
            {report.derp.verified
              ? "This contract was confirmed against this wallet's own reward history — it actually minted or delivered the DERP being mined here. Names and symbols alone were not accepted, because spoof contracts copy both."
              : "The candidate DERP contract has NOT been confirmed against this wallet's reward history, so no DERP balance or value is being attributed to it. Confirm it manually in Settings if you are certain it is correct. Valuing the wrong token would be worse than showing nothing."}
          </CardDescription>
        </CardHeader>
        <CardContent className="text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="tabular text-terminal-300">{report.derp.address ?? "not identified"}</span>
            {report.derp.address ? (
              <a
                href={tokenExplorerUrl(ROBINHOOD_CHAIN_ID, report.derp.address)}
                target="_blank"
                rel="noreferrer"
                className="text-ore-500 underline underline-offset-2"
              >
                View on explorer
              </a>
            ) : null}
            <span className="text-terminal-500">Price source: {report.derp.priceProvider ?? "unavailable"}</span>
          </div>
        </CardContent>
      </Card>

      {/* Headline */}
      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Panel>
          <Metric
            label="DERP balance"
            metric={
              report.derp.verified
                ? estimated(report.derp.balance, "HIGH", "Net of all verified inbound and outbound transfers.")
                : unavailable<number>("DERP contract not verified.")
            }
            format={(v) => formatNumber(v, 0)}
            size="lg"
            help="DERP currently held across the main wallet and any verified shadow/delegate addresses."
          />
        </Panel>
        <Panel>
          <Metric
            label="Total DERP emitted"
            metric={
              report.derp.verified
                ? estimated(report.derp.emitted, "HIGH", "Summed from classified print and claim events.")
                : unavailable<number>("DERP contract not verified.")
            }
            format={(v) => formatNumber(v, 0)}
            size="lg"
            help="All DERP ever received from mining. Differs from the balance if any has been sold or transferred."
          />
        </Panel>
        <Panel>
          <Metric
            label="Spot price"
            metric={report.derp.spotUsd}
            format={(v) => `$${v.toPrecision(5)}`}
            help="Mid-market price. Useful as a reference, misleading as a valuation — you cannot sell a whole balance at the mid."
          />
        </Panel>
        <Panel>
          <Metric
            label="Pool liquidity"
            metric={report.derp.liquidityUsd}
            format={(v) => `$${formatNumber(v, 0)}`}
            help="Total value locked in the deepest pool. This is what determines how much your sale moves the price. Without it, slippage cannot honestly be estimated."
          />
        </Panel>
        <Panel>
          <Metric
            label="24h volume"
            metric={report.derp.volume24hUsd}
            format={(v) => `$${formatNumber(v, 0)}`}
            help="How much trades in a day. If your balance is large relative to this, selling it will take time or move the market."
          />
        </Panel>
        <Panel>
          <Metric
            label="Executable value (100%)"
            metric={fmt.convert(report.derp.executableProceedsUsd)}
            format={fmt.format}
            size="lg"
            help="What selling the entire balance would actually realise after price impact and swap fees. This is the number used everywhere in this app instead of balance × spot."
          />
        </Panel>
      </section>

      {/* Sale ladder */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Estimated proceeds by sale size</CardTitle>
          <CardDescription>
            Modelled on a constant-product pool: proceeds ≈ notional ÷ (1 + 2×notional ÷ liquidity),
            then the swap fee. Price impact rises superlinearly with size, which is why selling in
            pieces beats selling all at once.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.derp.saleLadder.length === 0 ? (
            <EmptyState
              title="No sale quotes available"
              body="A quote needs both a DERP price and pool liquidity. Configure a price provider, or set a manual price override in Settings."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Sell</Th>
                  <Th>DERP</Th>
                  <Th>Naive value at spot</Th>
                  <Th>Actual proceeds</Th>
                  <Th>Price impact</Th>
                  <Th>Slippage cost</Th>
                  <Th>Realised price/DERP</Th>
                </tr>
              </thead>
              <tbody>
                {report.derp.saleLadder.map((quote) => (
                  <tr key={quote.fraction}>
                    <Td className="font-medium text-terminal-100">
                      {(quote.fraction * 100).toFixed(0)}%
                    </Td>
                    <Td className="tabular">{formatNumber(quote.derpAmount, 0)}</Td>
                    <Td className="tabular text-terminal-400">
                      ${formatNumber(quote.notionalUsd, 2)}
                    </Td>
                    <Td className="tabular font-medium text-terminal-100">
                      <InlineMetric
                        metric={quote.proceedsUsd}
                        format={(v) => `$${formatNumber(v, 2)}`}
                      />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={quote.priceImpact}
                        format={(v) => `${(v * 100).toFixed(2)}%`}
                      />
                    </Td>
                    <Td className="text-bad-500">
                      <InlineMetric
                        metric={quote.slippageUsd}
                        format={(v) => `−$${formatNumber(v, 2)}`}
                      />
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={quote.executionPriceUsd}
                        format={(v) => `$${v.toPrecision(5)}`}
                      />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Sell strategies */}
      <Card>
        <CardHeader>
          <CardTitle>Selling strategies compared</CardTitle>
          <CardDescription>
            Outcomes over 90 days under different DERP price paths, using real liquidity and price
            impact. No strategy is declared best — which one wins depends entirely on a price path
            nobody knows in advance.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.sellStrategies.length === 0 ? (
            <EmptyState
              title="Strategy comparison unavailable"
              body="This comparison needs a DERP price, pool liquidity and a measured daily emission rate. At least one is missing — see the Data Quality page."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Strategy</Th>
                  <Th>0.25×</Th>
                  <Th>0.5×</Th>
                  <Th>1×</Th>
                  <Th>2×</Th>
                  <Th>4×</Th>
                  <Th>Worst</Th>
                  <Th>Best</Th>
                </tr>
              </thead>
              <tbody>
                {report.sellStrategies.map((strategy) => (
                  <tr key={strategy.strategy}>
                    <Td>
                      <div className="font-medium text-terminal-100">{strategy.strategy}</div>
                      <div className="text-[10px] text-terminal-500">{strategy.description}</div>
                    </Td>
                    {["0.25x", "0.5x", "1x", "2x", "4x"].map((key) => (
                      <Td key={key} className="tabular">
                        ${formatNumber(strategy.outcomesByPriceMultiplier[key] ?? 0, 0)}
                      </Td>
                    ))}
                    <Td className="tabular text-bad-500">
                      ${formatNumber(strategy.worstCase, 0)}
                    </Td>
                    <Td className="tabular text-good-500">
                      ${formatNumber(strategy.bestCase, 0)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <p className="mt-3 text-[10px] leading-relaxed text-terminal-500">
            Column headings are the DERP price at the end of the 90 days, as a multiple of today's.
            A strategy that wins at 4× usually loses at 0.25×; that trade-off is the whole decision.
          </p>
        </CardContent>
      </Card>

      {isKnown(report.derp.executableProceedsUsd) && isKnown(report.derp.spotUsd) ? (
        <p className="mt-4 text-[11px] leading-relaxed text-warn-500">
          Selling the whole balance realises{" "}
          {fmt.render(report.derp.executableProceedsUsd)} against a naive spot value of{" "}
          {fmt.render(
            estimated(report.derp.balance * report.derp.spotUsd.value, "MEDIUM"),
          )}
          . A portfolio tracker would show you the larger number.
        </p>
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
