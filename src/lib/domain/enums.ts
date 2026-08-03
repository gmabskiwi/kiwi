/**
 * Canonical value lists for the enum-like String columns in schema.prisma.
 * SQLite has no native enum support via Prisma, so these lists (plus the Zod
 * unions built from them in src/lib/schemas) are the single source of truth.
 */

export const TX_CATEGORIES = [
  "NFT_PURCHASE",
  "NFT_SALE",
  "NFT_MINT",
  "NFT_TRANSFER",
  "BRIDGE_MINEBOY_TO_PITBOY",
  "BRIDGE_PITBOY_TO_MINEBOY",
  "PANEL_CREATION",
  "ANCHOR_ASSIGNMENT",
  "SEAT_ACTIVATION",
  "SEAT_DEACTIVATION",
  "SHIFT_START",
  "SHIFT_COMPLETION",
  "MINING_PROOF",
  "DERP_PRINT",
  "DERP_CLAIM",
  "DERP_SALE",
  "DERP_PURCHASE",
  "MINING_FEE",
  "GAS_TANK_DEPOSIT",
  "GAS_TANK_WITHDRAWAL",
  "SHADOW_CREATION",
  "MARKETPLACE_FEE",
  "CREATOR_ROYALTY",
  "GAS_EXPENSE",
  "UNCLASSIFIED_STONKPIT",
  "UNRELATED",
] as const;
export type TxCategory = (typeof TX_CATEGORIES)[number];

/** Human labels for the UI. */
export const TX_CATEGORY_LABELS: Record<TxCategory, string> = {
  NFT_PURCHASE: "NFT purchase",
  NFT_SALE: "NFT sale",
  NFT_MINT: "NFT mint",
  NFT_TRANSFER: "NFT transfer",
  BRIDGE_MINEBOY_TO_PITBOY: "MineBoy → PitBoy bridge",
  BRIDGE_PITBOY_TO_MINEBOY: "PitBoy → MineBoy bridge",
  PANEL_CREATION: "Panel creation",
  ANCHOR_ASSIGNMENT: "Anchor assignment",
  SEAT_ACTIVATION: "Seat activation",
  SEAT_DEACTIVATION: "Seat deactivation",
  SHIFT_START: "Shift start / clock-in",
  SHIFT_COMPLETION: "Shift completion",
  MINING_PROOF: "Mining proof submission",
  DERP_PRINT: "DERP print / mining reward",
  DERP_CLAIM: "DERP claim",
  DERP_SALE: "DERP sale",
  DERP_PURCHASE: "DERP purchase",
  MINING_FEE: "Mining fee",
  GAS_TANK_DEPOSIT: "Gas-tank deposit",
  GAS_TANK_WITHDRAWAL: "Gas-tank withdrawal",
  SHADOW_CREATION: "Shadow / delegate creation",
  MARKETPLACE_FEE: "Marketplace fee",
  CREATOR_ROYALTY: "Creator royalty",
  GAS_EXPENSE: "Gas expense",
  UNCLASSIFIED_STONKPIT: "Unclassified StonkPit interaction",
  UNRELATED: "Unrelated wallet activity",
};

/**
 * Categories that represent capital going out of the operation and therefore
 * belong in "total capital deployed".
 */
export const CAPITAL_OUTFLOW_CATEGORIES: readonly TxCategory[] = [
  "NFT_PURCHASE",
  "NFT_MINT",
  "MARKETPLACE_FEE",
  "CREATOR_ROYALTY",
  "SEAT_ACTIVATION",
  "PANEL_CREATION",
  "MINING_FEE",
  "SHIFT_START",
  "BRIDGE_MINEBOY_TO_PITBOY",
  "BRIDGE_PITBOY_TO_MINEBOY",
];

/** Categories whose fees recur per shift and so are marginal, not sunk. */
export const MARGINAL_COST_CATEGORIES: readonly TxCategory[] = [
  "MINING_FEE",
  "SHIFT_START",
  "SHIFT_COMPLETION",
  "MINING_PROOF",
  "GAS_EXPENSE",
];

/**
 * Costs that are sunk once paid. They belong in ROI and payback but must NOT
 * influence the marginal "keep mining this activated seat?" decision.
 */
export const SUNK_COST_CATEGORIES: readonly TxCategory[] = [
  "NFT_PURCHASE",
  "NFT_MINT",
  "MARKETPLACE_FEE",
  "CREATOR_ROYALTY",
  "SEAT_ACTIVATION",
  "PANEL_CREATION",
  "BRIDGE_MINEBOY_TO_PITBOY",
  "BRIDGE_PITBOY_TO_MINEBOY",
  "SHADOW_CREATION",
];

export const CONTRACT_PURPOSES = [
  "DERP_TOKEN",
  "PITBOYS_NFT",
  "MINEBOYS_NFT",
  "SHADOWBOYS_NFT",
  "MINING_PANEL",
  "MINING_CONTROLLER",
  "SHIFT_MANAGER",
  "GAS_TANK",
  "SHADOW_FACTORY",
  "BRIDGE",
  "MARKETPLACE",
  "ROYALTY_SPLITTER",
  "DEX_POOL",
  "DEX_ROUTER",
  "OTHER_TOKEN",
  "UNKNOWN",
] as const;
export type ContractPurpose = (typeof CONTRACT_PURPOSES)[number];

export const CONFIDENCE_LEVELS = ["LOW", "MEDIUM", "HIGH"] as const;
export type Confidence = (typeof CONFIDENCE_LEVELS)[number];

/**
 * How a number came to exist. Every metric surfaced in the UI is tagged with
 * one of these so the user can tell measurement from guesswork.
 */
export const DATA_SOURCES = [
  "ONCHAIN", // measured directly from chain data
  "DASHBOARD", // read off a manual dashboard snapshot
  "ESTIMATED", // derived/modelled by this app
  "USER", // typed in by the user
  "UNAVAILABLE", // genuinely not known — never coerced to zero
] as const;
export type DataSource = (typeof DATA_SOURCES)[number];

export const DATA_SOURCE_LABELS: Record<DataSource, string> = {
  ONCHAIN: "On-chain measured",
  DASHBOARD: "Dashboard measured",
  ESTIMATED: "Estimated",
  USER: "User supplied",
  UNAVAILABLE: "Unavailable",
};

export const WALLET_ROLES = [
  "MAIN",
  "SHADOW",
  "DELEGATE",
  "GAS_TANK",
  "OPERATOR",
  "UNRELATED",
] as const;
export type WalletRole = (typeof WALLET_ROLES)[number];

export const DATA_QUALITY_CODES = [
  "MISSING_HISTORICAL_PRICE",
  "UNCLASSIFIED_TRANSACTIONS",
  "UNKNOWN_STONKPIT_CONTRACT",
  "MISSING_ELECTRICITY_INPUTS",
  "MISSING_DASHBOARD_SNAPSHOTS",
  "INCOMPLETE_APECHAIN_HISTORY",
  "RATE_LIMITED_API",
  "PRICE_FEED_DISAGREEMENT",
  "INSUFFICIENT_EMISSION_HISTORY",
  "PROVIDER_UNAVAILABLE",
  "DERP_CONTRACT_UNVERIFIED",
  "NO_INGEST_RUN",
] as const;
export type DataQualityCode = (typeof DATA_QUALITY_CODES)[number];

export const SEVERITIES = ["INFO", "WARNING", "CRITICAL"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const COST_COMPONENT_KINDS = [
  "PURCHASE_PRICE",
  "MARKETPLACE_FEE",
  "CREATOR_ROYALTY",
  "GAS",
  "BRIDGE_FEE",
  "ACTIVATION_FEE",
  "SETUP_COST",
  "ADJUSTMENT",
] as const;
export type CostComponentKind = (typeof COST_COMPONENT_KINDS)[number];

/** Cost kinds that are sunk for the marginal mining decision. */
export const SUNK_COST_COMPONENT_KINDS: readonly CostComponentKind[] = [
  "PURCHASE_PRICE",
  "MARKETPLACE_FEE",
  "CREATOR_ROYALTY",
  "BRIDGE_FEE",
  "ACTIVATION_FEE",
  "SETUP_COST",
];

export const ALLOCATION_METHODS = [
  "EQUAL",
  "BY_RARITY",
  "BY_TOKEN_PRICE",
  "MANUAL",
] as const;
export type AllocationMethod = (typeof ALLOCATION_METHODS)[number];

export const DISPLAY_CURRENCIES = ["GBP", "USD", "ETH", "DERP"] as const;
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number];

export const RECOMMENDED_ACTIONS = [
  "CONTINUE_MINING_ALL",
  "MINE_FEWER_SEATS",
  "PAUSE_MINING",
  "CLAIM_DERP",
  "SELL_DERP_PERCENTAGE",
  "SELL_DERP_TO_RECOVER_CAPITAL",
  "HOLD_DERP",
  "SELL_NON_ANCHOR_PITBOY",
  "SELL_MULTIPLE_PITBOYS",
  "DO_NOT_SELL_ANCHOR",
  "SELL_OR_REPLACE_ANCHOR",
  "BUY_AND_ACTIVATE_ANOTHER",
  "DO_NOT_ADD_MINERS",
] as const;
export type RecommendedAction = (typeof RECOMMENDED_ACTIONS)[number];

export const RECOMMENDED_ACTION_LABELS: Record<RecommendedAction, string> = {
  CONTINUE_MINING_ALL: "Continue mining all nine",
  MINE_FEWER_SEATS: "Mine fewer seats",
  PAUSE_MINING: "Pause mining",
  CLAIM_DERP: "Claim DERP",
  SELL_DERP_PERCENTAGE: "Sell a percentage of DERP",
  SELL_DERP_TO_RECOVER_CAPITAL: "Sell enough DERP to recover initial capital",
  HOLD_DERP: "Hold DERP",
  SELL_NON_ANCHOR_PITBOY: "Sell a non-anchor PitBoy",
  SELL_MULTIPLE_PITBOYS: "Sell multiple PitBoys",
  DO_NOT_SELL_ANCHOR: "Do not sell anchor #2732",
  SELL_OR_REPLACE_ANCHOR: "Sell or replace anchor #2732 after reactivation costs",
  BUY_AND_ACTIVATE_ANOTHER: "Buy and activate another PitBoy",
  DO_NOT_ADD_MINERS: "Do not add more miners",
};

export const SCENARIO_CASES = ["CONSERVATIVE", "BASE", "OPTIMISTIC"] as const;
export type ScenarioCase = (typeof SCENARIO_CASES)[number];
