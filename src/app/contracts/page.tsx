import * as React from "react";
import { buildReport } from "@/lib/analysis/report";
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
  type BadgeTone,
} from "@/components/ui/primitives";
import { formatRelative, shortAddress } from "@/lib/utils";

export const dynamic = "force-dynamic";

const CONFIDENCE_TONE: Record<string, BadgeTone> = {
  HIGH: "good",
  MEDIUM: "warn",
  LOW: "bad",
};

const PURPOSE_TONE: Record<string, BadgeTone> = {
  DERP_TOKEN: "ore",
  PITBOYS_NFT: "info",
  MINEBOYS_NFT: "info",
  SHADOWBOYS_NFT: "info",
  MINING_PANEL: "good",
  MINING_CONTROLLER: "good",
  SHIFT_MANAGER: "good",
  GAS_TANK: "warn",
  SHADOW_FACTORY: "warn",
  BRIDGE: "info",
  UNKNOWN: "bad",
};

export default async function ContractsPage(): Promise<React.JSX.Element> {
  const report = await buildReport();

  const classified = report.contracts.filter((c) => c.purpose !== "UNKNOWN");
  const unknown = report.contracts.filter((c) => c.purpose === "UNKNOWN");

  return (
    <>
      <PageHeader
        title="Contract Registry"
        description="Every contract this wallet touched, what it is, and the evidence for that conclusion. A contract is never classified from its name — names and symbols are freely spoofable and carry almost no weight in the scoring."
      />

      <DataQualityBanner issues={report.dataQuality} limit={2} />

      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Contracts discovered" value={report.contracts.length.toString()} />
        <Stat label="Classified" value={classified.length.toString()} tone="good" />
        <Stat
          label="Unknown role"
          value={unknown.length.toString()}
          tone={unknown.length > 0 ? "warn" : "good"}
        />
        <Stat
          label="Linked accounts"
          value={report.linkedAccounts.length.toString()}
          hint="Shadow, delegate or gas-tank addresses proven to belong to this operation."
        />
      </section>

      {/* Linked accounts */}
      {report.linkedAccounts.length > 0 ? (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle>Shadow and delegate accounts</CardTitle>
            <CardDescription>
              Addresses that submit mining work on the wallet's behalf. Being funded by the main
              wallet is NOT enough to be linked — an address must also operate the same StonkPit
              contracts, or be named in a shadow-creation transaction. That is what stops unrelated
              recipients being swept into the accounting.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <thead>
                <tr>
                  <Th>Address</Th>
                  <Th>Role</Th>
                  <Th>Confidence</Th>
                  <Th>Evidence</Th>
                </tr>
              </thead>
              <tbody>
                {report.linkedAccounts.map((account) => (
                  <tr key={`${account.address}-${account.role}`}>
                    <Td className="tabular text-terminal-200">{account.address}</Td>
                    <Td>
                      <Badge tone={account.role === "SHADOW" ? "ore" : "info"}>{account.role}</Badge>
                    </Td>
                    <Td>
                      <Badge tone={CONFIDENCE_TONE[account.confidence] ?? "warn"}>
                        {account.confidence}
                      </Badge>
                    </Td>
                    <Td className="max-w-lg">
                      <EvidenceList evidence={account.evidence} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Discovered contracts</CardTitle>
          <CardDescription>
            Discovery follows what the wallet actually did: every counterparty, every token contract
            that moved, every log emitter. Each is then probed for ERC-165 interfaces, a verified
            ABI, token metadata and — decisively — whether it ever sent this wallet the reward
            token.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.contracts.length === 0 ? (
            <EmptyState
              title="No contracts discovered yet"
              body="Contract discovery runs as part of ingestion. Press “Refresh chain data” in the sidebar."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Address</Th>
                  <Th>Chain</Th>
                  <Th>Name</Th>
                  <Th>Detected purpose</Th>
                  <Th>Verification</Th>
                  <Th>ABI source</Th>
                  <Th>Confidence</Th>
                  <Th>Interactions</Th>
                  <Th>Evidence</Th>
                  <Th>Last checked</Th>
                </tr>
              </thead>
              <tbody>
                {report.contracts.map((contract) => (
                  <tr key={`${contract.chainId}-${contract.address}`}>
                    <Td>
                      {contract.explorerUrl ? (
                        <a
                          href={contract.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="tabular text-ore-500 underline underline-offset-2"
                        >
                          {shortAddress(contract.address)}
                        </a>
                      ) : (
                        <span className="tabular">{shortAddress(contract.address)}</span>
                      )}
                    </Td>
                    <Td className="text-terminal-400">{contract.chainName}</Td>
                    <Td className="text-terminal-300">{contract.name ?? "—"}</Td>
                    <Td>
                      <Badge tone={PURPOSE_TONE[contract.purpose] ?? "neutral"}>
                        {contract.purpose.replace(/_/g, " ")}
                      </Badge>
                      {contract.userConfirmed ? <Badge tone="ore">Pinned</Badge> : null}
                    </Td>
                    <Td>
                      <Badge tone={contract.verification === "VERIFIED" ? "good" : "neutral"}>
                        {contract.verification}
                      </Badge>
                    </Td>
                    <Td className="text-terminal-400">{contract.abiSource}</Td>
                    <Td>
                      <Badge tone={CONFIDENCE_TONE[contract.confidence] ?? "warn"}>
                        {contract.confidence}
                      </Badge>
                    </Td>
                    <Td className="tabular">{contract.interactionCount}</Td>
                    <Td className="max-w-lg">
                      <EvidenceList evidence={contract.evidence} />
                    </Td>
                    <Td className="whitespace-nowrap text-terminal-500">
                      {formatRelative(contract.lastCheckedAt)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="mt-4 text-[10px] leading-relaxed text-terminal-600">
        Evidence weighting: ERC-165 interface support and reward flow score highest because they are
        structural and cannot be faked for this wallet's history. Token metadata scores near zero.
        If the only evidence for a contract is its name, the registry deliberately records it as
        UNKNOWN.
      </p>
    </>
  );
}

function EvidenceList({ evidence }: { evidence: unknown }): React.JSX.Element {
  const items = Array.isArray(evidence)
    ? (evidence as { kind?: string; detail?: string; url?: string }[])
    : [];
  if (items.length === 0) {
    return <span className="text-terminal-600">No evidence recorded</span>;
  }
  return (
    <ul className="space-y-0.5">
      {items.slice(0, 5).map((item, index) => (
        <li key={index} className="text-[10px] leading-relaxed text-terminal-400">
          <span className="text-terminal-500">{item.kind ?? "?"}:</span> {item.detail ?? ""}
        </li>
      ))}
    </ul>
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
