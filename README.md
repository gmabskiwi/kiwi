# DERP Mining Command Center

A read-only decision-support application for a StonkPit DERP mining operation on
Robinhood Chain. It answers one question — **what action most likely maximises
profit right now?** — and shows its working.

It is not a portfolio tracker. Every number is tied to a source, a confidence
level and an explanation, and the recommendation engine reasons in marginal
economics rather than headline balances.

> Unrelated earlier documentation that lived in this repository has been moved to
> [`docs/idearalph-mcp-install.md`](docs/idearalph-mcp-install.md).

---

## Quick start

```bash
npm install
cp .env.example .env      # optional: add provider keys
npm run setup             # prisma generate + db push + seed the supplied snapshot
npm run dev               # http://localhost:3000
```

Then press **“Refresh chain data”** in the sidebar to ingest the wallet's
history from Robinhood Chain and ApeChain.

Other commands:

```bash
npm test          # 130 unit tests over the calculation engines and classifier
npm run build     # production build (type errors fail the build)
npm run typecheck # tsc --noEmit
npm run db:reset  # wipe and re-seed the local SQLite database
npm run db:studio # browse the database
```

`npm run setup` is a convenience wrapper. If you prefer the steps individually:

```bash
npx prisma generate
npx prisma db push
npm run db:seed
```

---

## Security posture

This version is **entirely read-only**.

- It never asks for a seed phrase, private key, recovery phrase, wallet
  signature, wallet connection or transaction approval.
- There is **no transaction execution anywhere in the codebase**.
- It uses only public blockchain data and assumptions you enter yourself.
- **No API key is exposed to the browser.** Every provider call happens in a
  server-side route handler or a `server-only` module. There is no
  `NEXT_PUBLIC_*` variable carrying a secret.

---

## The design rule everything else follows

**A missing value is never shown as zero.**

A zero DERP price makes a real balance look worthless. A zero gas price makes a
transaction look free. Both would quietly corrupt every downstream figure, and
both are exactly what a naive implementation produces when a feed fails.

So every number in the app is a `Measured<T>`:

```ts
{ value: T | null, source, confidence, asOf, exact, note }
```

`source` is one of **On-chain measured**, **Dashboard measured**, **Estimated**,
**User supplied** or **Unavailable**. When a value is unavailable the UI renders
the word "Unavailable" plus the reason — and sums that depend on it propagate the
unavailability rather than silently dropping a term. Where a partial total is
genuinely more useful than none, it is shown with an explicit count of what was
excluded.

This is enforced by tests (`tests/missingData.test.ts`), not just convention.

---

## What it works out

### 1. Emissions

Two independent measurements, kept side by side and never blended silently:

- **Reward events** — actual DERP minted or claimed on chain. Exact.
- **Snapshot deltas** — differences between manual dashboard snapshots. This is
  the only way to see ticks, H/s and shift counts, which are browser state and
  cannot be reconstructed from chain history.

Rates are computed over 1h / 6h / 24h / 3d / 7d / lifetime windows, with rolling
averages and an EWMA. A window with fewer than two reward events reports its
*amount* exactly but its *rate* as unavailable — one print tells you a quantity,
not a frequency.

The app actively hunts for reasons today's rate will not continue: lengthening
gaps between prints, falling reward sizes, downtime, seat-count changes and mine
depletion.

### 2. Cost basis

Reconstructed per NFT from ETH/APE paid, marketplace fees, creator royalty, gas,
bridging and activation.

- **A bridge is never an acquisition.** A PitBoy arriving from the zero address
  with a token id already held on ApeChain is the *same asset*. It gets the
  bridge's gas as a cost and nothing else — no second purchase price, no phantom
  tenth NFT. A bridge out is likewise never a sale.
- **Bulk purchases are split exactly.** A transaction delivering four NFTs for
  one price splits it across the four with a largest-remainder rule, so the parts
  sum back to what you paid *to the wei*. The default is equal allocation and it
  is user-changeable.

### 3. Activation versus mining

Modelled as separate concepts, because they answer different questions:

| Decision | Activation cost |
|---|---|
| "Keep mining a seat I already activated?" | **Excluded** — sunk, unrecoverable by stopping |
| "Activate another seat?" | **Included in full** |
| "Has this operation paid back?" | **Included** |

Getting this wrong in either direction produces a confidently incorrect answer,
so it is pinned by tests.

### 4. Profit

Six concepts kept strictly apart: historical investment, marginal profitability,
realised profit, unrealised profit, liquidation value and opportunity cost.

DERP is valued at an **executable** price — what selling that size would actually
realise after price impact and swap fees — not at `balance × spot`. NFTs are
valued from the best standing *bid* where one exists; a floor *ask* is an asking
price nobody has agreed to pay, so it gets an extra haircut and is flagged HIGH
liquidity risk.

Break-even is computed twice: a **marginal** price (excluding sunk costs, which
answers "should I keep going?") and a **full-recovery** price (including
everything, which answers "will this ever pay back?").

### 5. The recommendation engine

Ranks candidate actions by expected net value, each with its horizon,
confidence, assumptions, risks and *what new data would change the call*.

Continuing to mine an activated seat must clear **all** of:

- incremental shift and mining fees
- incremental gas
- incremental electricity
- a token price/liquidity risk haircut
- the opportunity cost of holding rather than selling the NFT

"DERP received is worth more than gas" is explicitly **not** treated as
profitable — that test is in `tests/liquidation.test.ts`.

### 6. The anchor is not interchangeable

ShadowBoy **#2732** anchors the panel. The dashboard warns that transferring it
deactivates every paid activation, and that they reactivate only if the anchor
returns.

So selling it is costed properly: proceeds, minus reactivating every affected
seat, minus mining lost to downtime, minus the cost of promoting a replacement —
and if no replacement anchor exists, the app refuses to value the sale at all and
warns that it may end the operation rather than interrupt it.

---

## Contract discovery

Contracts are discovered by following what the wallet actually did — every
counterparty, every token contract that moved, every log emitter — then probed
for ERC-165 interfaces, verified ABIs and token metadata.

**Nothing is ever classified from its name.** Evidence is weighted:

| Evidence | Weight | Why |
|---|---|---|
| Reward flow (it actually sent us the token we mine) | 40 | Cannot be faked in *this wallet's* history |
| ERC-165 interface support | 40 | Structural, self-reported by bytecode |
| Verified-ABI function match | 30 | Needs two independent function hits |
| Same token id on both chains | 30 | Fingerprint of a bridge pairing |
| Token name / symbol | **5** | Trivially spoofable |

If the only evidence for a contract is its name, the registry records it as
`UNKNOWN`. The Contract Registry page shows every piece of evidence behind every
classification.

The same discipline applies to the **DERP token**. The supplied candidate
(`0x6543…41b9`) is treated as a *starting point*: it is only accepted once it is
confirmed to be a real ERC-20 that actually minted or delivered DERP to this
wallet. Until then it is reported as unverified and kept out of all valuation —
because valuing a spoof token is worse than showing nothing. A manual override
exists in Settings if you are certain.

## Shadow and delegate discovery

The dashboard reports "Shadow Summoned", so mining work may be submitted by a
separate funded address. Missing it would understate both activity and gas.

Discovery is deliberately conservative. **Receiving funds from the wallet is not
sufficient** — that would sweep in every exchange deposit and marketplace payout.
An address is only linked when it is named in a shadow-creation transaction, or
when it both operates the *same* StonkPit contracts *and* is funded by the main
wallet. Main-wallet, shadow/delegate and protocol activity stay separately
labelled throughout.

---

## Networks and data sources

Both chains were verified against current official documentation rather than
copied from a stale list, and `verifyChainId()` re-checks each endpoint at
runtime via `eth_chainId` — a misconfigured RPC is caught, not assumed.

| | Robinhood Chain | ApeChain |
|---|---|---|
| Chain ID | 4663 | 33139 |
| Gas token | ETH | APE |
| RPC | `rpc.mainnet.chain.robinhood.com` | `apechain.calderachain.xyz/http` |
| Explorer | `robinhoodchain.blockscout.com` | `apechain.calderaexplorer.xyz` |

Robinhood Chain is an Arbitrum Orbit L2 settling to Ethereum. Its public RPC is
rate-limited — set `ALCHEMY_ROBINHOOD_RPC_URL` (or any dedicated endpoint) and it
is used automatically in preference.

ApeChain is indexed because PitBoys are MineBoys bridged over LayerZero with the
same token id, so the original purchase very likely happened there.

**Price providers** use an adapter chain with fallbacks, tried in order:

- DERP — on-chain pool quote → GeckoTerminal → CoinGecko → manual override
- ETH / APE — CoinGecko → GeckoTerminal → manual override
- GBP/USD — FX API → CoinGecko cross rate → manual override
- NFTs — Reservoir (has bids, which matter more than floors) → OpenSea

When every provider for a value fails, it is marked unavailable and a manual
override becomes available — always tagged "User supplied" in the interface so it
cannot be mistaken for live market data.

### Caching and resilience

Server-side response caching with TTL, in-flight request de-duplication, a
per-provider token-bucket rate limiter, exponential backoff with jitter on
429/5xx, fail-fast on other 4xx, provider fallback, database persistence, manual
refresh and last-successful-update timestamps. A page load does not re-fetch the
chain.

---

## Pages

**Overview** · **Mining** · **Profit & Loss** · **NFTs** · **DERP Inventory** ·
**Transactions** · **Scenarios** · **Recommendations** · **Contract Registry** ·
**Settings & Data Quality**

Every metric carries a plain-English tooltip. Charts cover emissions over time,
DERP per seat per day, gross versus net revenue, cumulative costs and revenue,
payback progress, NFT cost versus liquidation value, and profit surfaces across
DERP price and emission-decay assumptions.

Transaction classifications can be corrected by hand; the correction is stored as
an override so the raw chain record and the classifier's own reasoning are never
destroyed.

---

## Tests

```bash
npm test
```

130 tests covering bulk-purchase allocation, bridges not counting as purchases,
activation costs in ROI but out of marginal decisions, gas and historical price
conversion, emission rates, both break-even calculations, realised versus
unrealised profit, anchor-sale reactivation costs, slippage-adjusted DERP
liquidation, missing-data behaviour and transaction classification.

The classifier is pure and synchronous — same input, same output, always — which
is what makes it testable.

---

## Running in a restricted network

If the machine running this app cannot reach the chain hosts, ingestion still
completes and reports precisely what failed rather than hanging or producing
zeros. The Settings & Data Quality page then shows every affected feed as
Unavailable with its reason.

To ingest real data, the host needs outbound HTTPS to:
`rpc.mainnet.chain.robinhood.com`, `robinhoodchain.blockscout.com`,
`apechain.calderachain.xyz`, `apechain.calderaexplorer.xyz`, and whichever price
providers you configure.

---

## Notes and limitations

- **v1 is read-only by design.** No transaction execution.
- **Electricity defaults to excluded, not zero**, and warns until you supply
  wattage, tariff and hours. Only the *incremental* draw over baseline is charged
  to mining.
- **Annualised return is flagged unreliable below 90 days of history.** A short
  sample compounded to a year is a meaningless number.
- **No price prediction is presented as fact.** Scenarios are explicit,
  editable assumptions, and every case decays emissions — including the
  optimistic one.
- **Spare panel capacity is not assumed to be free.** The dashboard shows 9 of
  16 seats used, but the buy-another-miner analysis flags that occupying an
  unused seat has *not* been confirmed to be free of panel-level cost.
- Styling is original. No StonkPit assets or branding are used.

This is decision support, not financial advice.
