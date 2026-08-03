import * as React from "react";
import { buildReport } from "@/lib/analysis/report";
import { makeFormatter } from "@/lib/display";
import { DataQualityBanner } from "@/components/DataQualityBanner";
import { RecommendationCard } from "@/components/RecommendationCard";
import { Metric } from "@/components/Metric";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
} from "@/components/ui/primitives";
import { estimated, userSupplied } from "@/lib/domain/provenance";

export const dynamic = "force-dynamic";

export default async function RecommendationsPage(): Promise<React.JSX.Element> {
  const report = await buildReport();
  const fmt = makeFormatter(report.settings.display.currency, report.rates);
  const money = (usd: number): string => fmt.render(estimated(usd, "MEDIUM"));
  const { ranked, advisories, primary } = report.recommendations;

  return (
    <>
      <PageHeader
        title="Recommendations"
        description="Candidate actions ranked by estimated expected net value. Sunk costs are excluded from every continue/stop decision, and mining is never called profitable merely because DERP received is worth more than gas."
      />

      <DataQualityBanner issues={report.dataQuality} limit={3} />

      {/* The decision rule, stated openly */}
      <Card className="mb-4 border-terminal-600">
        <CardHeader>
          <CardTitle>How these are decided</CardTitle>
          <CardDescription>
            Continuing to mine an already-activated seat must clear ALL of the following, not just
            gas. If it only beats gas, it is destroying value.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Metric
            label="Risk-adjusted revenue / seat / day"
            metric={fmt.convert(report.profit.netProfitPerMinerPerDayUsd)}
            format={fmt.format}
            signed
            help="Gross DERP revenue per seat, reduced by the token price/liquidity risk haircut, less all incremental costs."
          />
          <Metric
            label="Marginal cost / day"
            metric={fmt.convert(report.breakEven.marginalBreakEvenPriceUsd)}
            format={(v) => `$${v.toPrecision(4)}`}
            help="The DERP price below which a day of mining no longer covers shift fees, gas and electricity."
          />
          <Metric
            label="Price cushion"
            metric={report.breakEven.priceCushion}
            format={(v) => `${(v * 100).toFixed(1)}%`}
            signed
            help="How far DERP can fall before mining an activated seat stops paying its way."
          />
          <Metric
            label="Electricity"
            metric={
              report.electricity.excluded
                ? { value: null, source: "UNAVAILABLE", confidence: "LOW", asOf: null, exact: false, note: report.electricity.warning ?? "Not configured." }
                : fmt.convert(estimated(report.electricity.costPerDay.value ?? 0, "HIGH"))
            }
            format={fmt.format}
            help="Incremental electricity attributable to mining — the extra draw over baseline, not the device's whole consumption. Excluded until you supply the inputs, which means profits above are overstated."
          />
          <Metric
            label="Opportunity cost"
            metric={userSupplied(
              report.settings.market.opportunityCostAnnualRate,
              "Annual return the capital tied up in the NFTs could earn elsewhere.",
            )}
            format={(v) => `${(v * 100).toFixed(1)}% / yr`}
            help="Holding an NFT to mine it means not selling it. That forgone capital is charged against the mining decision."
          />
        </CardContent>
      </Card>

      {primary ? (
        <section className="mb-5">
          <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-terminal-400">
            Recommended action
          </h2>
          <RecommendationCard recommendation={primary} formatMoney={money} primary />
        </section>
      ) : (
        <EmptyState
          title="No recommendation can be made"
          body="The engine needs a measured emission rate, a DERP price and the recurring cost of mining. It will not guess: an action recommended from missing data is worse than none."
        />
      )}

      {ranked.length > 1 ? (
        <section className="mb-5">
          <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-terminal-400">
            Ranked alternatives
          </h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {ranked.slice(1).map((recommendation, index) => (
              <RecommendationCard
                key={`${recommendation.action}-${index}`}
                recommendation={recommendation}
                rank={index + 2}
                formatMoney={money}
              />
            ))}
          </div>
        </section>
      ) : null}

      {advisories.length > 0 ? (
        <section>
          <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-terminal-400">
            Advisories — not ranked, but they constrain what you should do
          </h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {advisories.map((advisory, index) => (
              <RecommendationCard
                key={`${advisory.action}-${index}`}
                recommendation={advisory}
                formatMoney={money}
              />
            ))}
          </div>
        </section>
      ) : null}

      <p className="mt-5 text-[10px] leading-relaxed text-terminal-600">
        Ranking is by estimated expected net value over each action's stated horizon. Expected value
        is not certainty: an action ranked first with LOW confidence is a weaker call than one
        ranked second with HIGH confidence. Read the assumptions and risks on each card before
        acting. This is decision support, not financial advice.
      </p>
    </>
  );
}
