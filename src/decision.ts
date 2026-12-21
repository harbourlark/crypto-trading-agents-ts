import { clamp, round } from "./analysts/indicators.js";
import type { Action, AnalystReport, MarketSnapshot, TradeProposal } from "./types.js";

export interface DecisionWeights {
  price: number;
  orderbook: number;
  funding: number;
}

export const DEFAULT_WEIGHTS: DecisionWeights = { price: 0.55, orderbook: 0.3, funding: 0.15 };

export interface DecisionOptions {
  weights?: Partial<DecisionWeights>;
  /** Score magnitude needed to leave "hold". */
  actionThreshold?: number;
  /** Target notional for a full-conviction proposal, in quote currency. */
  targetNotional?: number;
  leverage?: number;
}

/** Combines analyst reports into one proposal. Deterministic: the same reports give the same proposal. */
export function decide(snapshot: MarketSnapshot, reports: readonly AnalystReport[], options: DecisionOptions = {}): TradeProposal {
  const weights: DecisionWeights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const threshold = options.actionThreshold ?? 0.2;
  const targetNotional = options.targetNotional ?? 100;
  const leverage = options.leverage ?? 1;

  let weighted = 0;
  let totalWeight = 0;
  let confidenceSum = 0;
  let confidenceWeight = 0;
  const rationale: string[] = [];
  for (const report of reports) {
    rationale.push(report.analyst + ": " + report.stance + " (" + report.score + "). " + report.summary);
    const weight = (weights as unknown as Record<string, number | undefined>)[report.analyst];
    if (weight === undefined || report.analyst === "risk-manager") continue;
    weighted += weight * report.score * Math.max(report.confidence, 0.1);
    totalWeight += weight * Math.max(report.confidence, 0.1);
    confidenceSum += weight * report.confidence;
    confidenceWeight += weight;
  }
  const score = totalWeight > 0 ? clamp(weighted / totalWeight) : 0;
  let confidence = confidenceWeight > 0 ? confidenceSum / confidenceWeight : 0;

  const riskReport = reports.find((r) => r.analyst === "risk-manager");
  if (riskReport && riskReport.flags.length > 0) {
    confidence *= 0.75;
    rationale.push("risk-manager flags: " + riskReport.flags.join("; "));
  }

  const action: Action = score >= threshold ? "buy" : score <= -threshold ? "sell" : "hold";
  const price = snapshot.ticker.last;
  const conviction = clamp(Math.abs(score), 0, 1);
  const quantity = action === "hold" || price <= 0 ? 0 : (targetNotional * Math.max(conviction, 0.25)) / price;

  return {
    exchange: snapshot.exchange,
    symbol: snapshot.symbol,
    action,
    score: round(score),
    confidence: round(clamp(confidence, 0, 1), 3),
    quantity: Number(quantity.toPrecision(6)),
    referencePrice: price,
    leverage,
    rationale,
  };
}
