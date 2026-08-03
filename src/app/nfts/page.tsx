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
import { CostVsValueChart } from "@/components/charts";
import { isKnown } from "@/lib/domain/provenance";
import { ANCHOR_WARNING } from "@/lib/config/protocol";
import { formatDateTime, formatNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function NftsPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const fmt = makeFormatter(report.settings.display.currency, report.rates);

  const chartData = report.nfts
    .filter((n) => isKnown(n.costBasisUsd) || isKnown(n.liquidation.netNative))
    .map((n) => ({
      tokenId: `#${n.tokenId}`,
      costUsd: isKnown(n.costBasisUsd) ? n.costBasisUsd.value : 0,
      liquidationUsd:
        isKnown(n.liquidation.netNative) && isKnown(report.rates.ethUsd)
          ? n.liquidation.netNative.value * report.rates.ethUsd.value
          : 0,
    }));

  return (
    <>
      <PageHeader
        title="NFTs"
        description="What each NFT actually cost, and what each would actually net if sold. Token ids are tracked across MineBoys and PitBoys, so a bridge is a move — never a sale plus a new purchase, and never a phantom extra NFT."
      />

      <DataQualityBanner issues={report.dataQuality} limit={2} />

      {/* Anchor warning */}
      <Card className="mb-4 border-bad-500/50 bg-bad-500/5">
        <CardHeader>
          <CardTitle className="text-bad-500">Anchor: {report.nfts.find((n) => n.isAnchor)?.displayName ?? "ShadowBoy #2732"}</CardTitle>
          <CardDescription className="text-terminal-300">{ANCHOR_WARNING}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-5">
          <Metric
            label="Expected sale proceeds"
            metric={fmt.convert(report.anchorSale.netProceedsUsd)}
            format={fmt.format}
            help="Net of the creator royalty, marketplace fee and gas — before any operational consequence is counted."
          />
          <Metric
            label="Reactivation cost"
            metric={fmt.convert(report.anchorSale.reactivationCostUsd)}
            format={fmt.format}
            help="Cost of re-hiring every seat the transfer would deactivate. This is a fresh capital cost, not a fee."
          />
          <Metric
            label="Downtime cost"
            metric={fmt.convert(report.anchorSale.downtimeCostUsd)}
            format={fmt.format}
            help="Mining profit lost while the panel is re-established, priced at net profit per seat-hour."
          />
          <Metric
            label="Replacement anchor cost"
            metric={fmt.convert(report.anchorSale.replacementCostUsd)}
            format={fmt.format}
            help="Cost of promoting another owned NFT to anchor. Unavailable when no replacement exists — in which case selling may end the operation."
          />
          <Metric
            label="Net effect of selling"
            metric={fmt.convert(report.anchorSale.netEffectUsd)}
            format={fmt.format}
            size="lg"
            signed
            help="Proceeds less reactivation, downtime and replacement costs. A negative number means selling the anchor destroys more value than it raises."
          />
        </CardContent>
        <CardContent className="pt-0">
          <ul className="space-y-1">
            {report.anchorSale.warnings.map((warning, index) => (
              <li key={index} className="text-[11px] leading-relaxed text-warn-500">
                • {warning}
              </li>
            ))}
          </ul>
          {report.anchorSale.destroysValue === true ? (
            <Badge tone="bad" className="mt-2">
              Selling the anchor destroys value
            </Badge>
          ) : null}
        </CardContent>
      </Card>

      {/* Market data */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Collection market</CardTitle>
          <CardDescription>
            A floor listing is an asking price, not proceeds. The best standing bid is what you
            could actually accept today, which is why it drives the liquidation value.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Metric
            label="Collection floor"
            metric={report.nftMarket.floorNative}
            format={(v) => `Ξ${formatNumber(v, 4)}`}
            help="Lowest current ask. Nobody has agreed to pay this — it is what a seller hopes for."
          />
          <Metric
            label="Best collection offer"
            metric={report.nftMarket.bestOfferNative}
            format={(v) => `Ξ${formatNumber(v, 4)}`}
            help="Highest standing bid across the collection. This is an executable price: you can accept it now."
          />
          <Metric
            label="24h volume"
            metric={report.nftMarket.volume24hNative}
            format={(v) => `Ξ${formatNumber(v, 3)}`}
            help="Trading volume in the last day. Thin volume means a sale may take days, which is a real cost."
          />
          <Metric
            label="Listed"
            metric={report.nftMarket.listedCount}
            format={(v) => formatNumber(v, 0)}
            help="How many are currently for sale. Heavy listing pressure suppresses achievable prices."
          />
          <Metric
            label="Collection size"
            metric={report.nftMarket.tokenCount}
            format={(v) => formatNumber(v, 0)}
            help="Total tokens in the collection."
          />
        </CardContent>
        {report.nftMarket.comparableSales.length > 0 ? (
          <CardContent className="pt-0">
            <div className="mb-1 text-[10px] uppercase tracking-wider text-terminal-500">
              Recent comparable sales
            </div>
            <div className="flex flex-wrap gap-1.5">
              {report.nftMarket.comparableSales.slice(0, 12).map((sale, index) => (
                <Badge key={index} tone="neutral">
                  {sale.tokenId ? `#${sale.tokenId}` : "?"} ·{" "}
                  {sale.priceNative !== null ? `Ξ${sale.priceNative.toFixed(3)}` : "?"}
                </Badge>
              ))}
            </div>
          </CardContent>
        ) : null}
      </Card>

      {/* Per-NFT table */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Cost basis per NFT</CardTitle>
          <CardDescription>
            Purchase price, marketplace fee, creator royalty, gas, bridging and activation, each
            attributed to a specific token id. Bulk purchases are split using the{" "}
            {report.settings.accounting.allocationMethod} allocation method, exactly, so the parts
            sum back to what you paid.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.nfts.length === 0 ? (
            <EmptyState
              title="No NFTs discovered yet"
              body="NFTs are found by reading this wallet's transfer history on both chains. Run an ingestion from the sidebar. Only the anchor #2732 is pre-seeded, because it is the one token id the dashboard reveals."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>NFT</Th>
                  <Th>Chain</Th>
                  <Th>Acquired</Th>
                  <Th>Cost basis</Th>
                  <Th>Liquidation basis</Th>
                  <Th>Net if sold</Th>
                  <Th>Liquidity risk</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {report.nfts.map((nft) => (
                  <tr key={nft.tokenId} className={nft.isAnchor ? "bg-bad-500/5" : undefined}>
                    <Td className="font-medium text-terminal-100">
                      <div className="flex items-center gap-1.5">
                        {nft.displayName}
                        {nft.isAnchor ? <Badge tone="bad">Anchor</Badge> : null}
                      </div>
                      {nft.warning ? (
                        <div className="mt-0.5 text-[10px] text-warn-500">{nft.warning}</div>
                      ) : null}
                    </Td>
                    <Td>{nft.currentChainId === 33139 ? "ApeChain" : "Robinhood"}</Td>
                    <Td className="whitespace-nowrap text-terminal-400">
                      {formatDateTime(nft.acquiredAt)}
                    </Td>
                    <Td>
                      <InlineMetric metric={fmt.convert(nft.costBasisUsd)} format={fmt.format} />
                      <div className="tabular text-[10px] text-terminal-500">
                        {nft.costBasisEth > 0 ? `Ξ${nft.costBasisEth.toFixed(5)}` : ""}
                        {nft.costBasisApe > 0 ? ` ${nft.costBasisApe.toFixed(3)} APE` : ""}
                      </div>
                    </Td>
                    <Td>
                      <Badge
                        tone={
                          nft.liquidation.basis === "TOKEN_OFFER" ||
                          nft.liquidation.basis === "COLLECTION_OFFER"
                            ? "good"
                            : nft.liquidation.basis === "FLOOR_HAIRCUT"
                              ? "warn"
                              : "bad"
                        }
                      >
                        {nft.liquidation.basis.replace(/_/g, " ")}
                      </Badge>
                    </Td>
                    <Td>
                      <InlineMetric
                        metric={nft.liquidation.netNative}
                        format={(v) => `Ξ${formatNumber(v, 4)}`}
                      />
                    </Td>
                    <Td>
                      <Badge
                        tone={
                          nft.liquidation.liquidityRisk === "LOW"
                            ? "good"
                            : nft.liquidation.liquidityRisk === "MEDIUM"
                              ? "warn"
                              : "bad"
                        }
                      >
                        {nft.liquidation.liquidityRisk}
                      </Badge>
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {nft.activated ? <Badge tone="info">Activated</Badge> : null}
                        {nft.mining ? <Badge tone="good">Mining</Badge> : null}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Cost components detail */}
      {report.nfts.some((n) => n.components.length > 0) ? (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle>Cost components</CardTitle>
            <CardDescription>
              Every attributable line, with the transaction it came from and the allocation share
              applied.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <thead>
                <tr>
                  <Th>NFT</Th>
                  <Th>Kind</Th>
                  <Th>Amount</Th>
                  <Th>Allocation</Th>
                  <Th>Why</Th>
                </tr>
              </thead>
              <tbody>
                {report.nfts.flatMap((nft) =>
                  nft.components.map((component, index) => (
                    <tr key={`${nft.tokenId}-${index}`}>
                      <Td className="text-terminal-200">{nft.displayName}</Td>
                      <Td>
                        <Badge
                          tone={component.kind === "ACTIVATION_FEE" ? "info" : "neutral"}
                        >
                          {component.kind.replace(/_/g, " ")}
                        </Badge>
                      </Td>
                      <Td className="tabular">
                        {(Number(component.amountRaw) / 1e18).toFixed(6)}{" "}
                        {component.currencySymbol}
                      </Td>
                      <Td className="tabular">
                        {(component.allocationShare * 100).toFixed(1)}% ·{" "}
                        {component.allocationMethod}
                      </Td>
                      <Td className="max-w-md text-terminal-400">{component.note}</Td>
                    </tr>
                  )),
                )}
              </tbody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Acquisition cost versus current liquidation value</CardTitle>
        </CardHeader>
        <CardContent>
          <CostVsValueChart
            data={chartData}
            currencyLabel="$"
            emptyReason="Needs both an ingested cost basis and marketplace data. Add a manual floor override in Settings if no marketplace API is configured."
          />
        </CardContent>
      </Card>
    </>
  );
}
