import type { Candle, ExchangeId, FundingRate, OrderBook, PerpTicker } from "./exchanges/types.js";

export type { Candle, ExchangeId, FundingRate, OrderBook, PerpTicker };

/** Everything the analysts see for one symbol on one exchange. Built from keyless public endpoints. */
export interface MarketSnapshot {
  exchange: ExchangeId;
  symbol: string;
  fetchedAt: string;
  ticker: PerpTicker;
  orderBook: OrderBook;
  /** Hourly candles, oldest first. May be empty when a venue has no candle adapter. */
  candles: Candle[];
  funding: FundingRate | null;
  /** Parts of the snapshot that could not be loaded, with the reason. */
  warnings: string[];
}

export type Stance = "bullish" | "bearish" | "neutral";

export interface AnalystReport {
  analyst: string;
  stance: Stance;
  /** -1 (strongly bearish) to 1 (strongly bullish). */
  score: number;
  /** 0 to 1. */
  confidence: number;
  summary: string;
  metrics: Record<string, number | string | null>;
  flags: string[];
}

export interface Analyst {
  readonly name: string;
  analyse(snapshot: MarketSnapshot): AnalystReport | Promise<AnalystReport>;
}

export type Action = "buy" | "sell" | "hold";

export interface TradeProposal {
  exchange: ExchangeId;
  symbol: string;
  action: Action;
  /** Aggregate analyst score, -1 to 1. */
  score: number;
  confidence: number;
  /** Base asset quantity before risk sizing. */
  quantity: number;
  referencePrice: number;
  leverage: number;
  rationale: string[];
}

export type ExecutionMode = "dry-run" | "testnet" | "mainnet";

export interface RiskLimits {
  /** Maximum notional value of one order, in quote currency. */
  maxOrderNotional: number;
  /** Maximum leverage the proposal may request. */
  maxLeverage: number;
  /** Base assets the framework may trade, e.g. ["BTC", "ETH", "SOL"]. */
  allowedSymbols: string[];
  /** Maximum acceptable order book spread in basis points. */
  maxSpreadBps: number;
  /** Minimum aggregate confidence needed to act. */
  minConfidence: number;
}

export interface RiskCheck {
  rule: string;
  passed: boolean;
  detail: string;
}

export interface RiskDecision {
  decision: "PASS" | "REJECT";
  mode: ExecutionMode;
  notional: number;
  checks: RiskCheck[];
}

export interface ExecutionResult {
  status: "dry-run" | "submitted" | "blocked" | "skipped";
  mode: ExecutionMode;
  detail: string;
  orderId?: string;
  request?: Record<string, unknown>;
}

export interface PipelineResult {
  snapshot: MarketSnapshot;
  reports: AnalystReport[];
  proposal: TradeProposal;
  risk: RiskDecision;
  execution: ExecutionResult;
}
