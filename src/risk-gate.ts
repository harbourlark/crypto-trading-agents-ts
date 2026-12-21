import type { ExecutionMode, MarketSnapshot, RiskCheck, RiskDecision, RiskLimits, TradeProposal } from "./types.js";

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxOrderNotional: 250,
  maxLeverage: 2,
  allowedSymbols: ["BTC", "ETH", "SOL"],
  maxSpreadBps: 15,
  minConfidence: 0.35,
};

export const MAINNET_OPT_IN_ENV = "CTA_ALLOW_MAINNET";

export function isMainnetAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env[MAINNET_OPT_IN_ENV] === "yes";
}

function round(value: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(value * f) / f;
}

/**
 * Deterministic pre-trade gate. It never calls an exchange. Every rule is reported,
 * and the proposal passes only when all rules pass.
 */
export function evaluateRiskGate(
  proposal: TradeProposal,
  snapshot: MarketSnapshot,
  mode: ExecutionMode,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  env: Record<string, string | undefined> = process.env,
): RiskDecision {
  const checks: RiskCheck[] = [];
  const symbol = proposal.symbol.trim().toUpperCase();
  const notional = proposal.quantity * proposal.referencePrice;

  if (proposal.action === "hold") {
    checks.push({ rule: "action_required", passed: false, detail: "proposal is hold, nothing to execute" });
    return { decision: "REJECT", mode, notional: 0, checks };
  }
  checks.push({ rule: "action_required", passed: true, detail: "proposal is " + proposal.action });

  checks.push({
    rule: "symbol_allow_list",
    passed: limits.allowedSymbols.map((s) => s.toUpperCase()).includes(symbol),
    detail: symbol + " must be one of " + limits.allowedSymbols.join(", "),
  });

  checks.push({
    rule: "positive_quantity",
    passed: Number.isFinite(proposal.quantity) && proposal.quantity > 0,
    detail: "quantity must be a positive number",
  });

  checks.push({
    rule: "max_order_notional",
    passed: Number.isFinite(notional) && notional > 0 && notional <= limits.maxOrderNotional,
    detail: "notional " + (Number.isFinite(notional) ? round(notional) : "n/a") + ", max " + limits.maxOrderNotional,
  });

  checks.push({
    rule: "max_leverage",
    passed: Number.isFinite(proposal.leverage) && proposal.leverage >= 1 && proposal.leverage <= limits.maxLeverage,
    detail: "leverage " + proposal.leverage + "x, allowed 1x to " + limits.maxLeverage + "x",
  });

  const bid = snapshot.orderBook.bids[0]?.[0];
  const ask = snapshot.orderBook.asks[0]?.[0];
  const spreadBps = bid && ask && bid > 0 && ask > 0 ? ((ask - bid) / ((ask + bid) / 2)) * 10_000 : null;
  checks.push({
    rule: "max_spread",
    passed: spreadBps !== null && spreadBps <= limits.maxSpreadBps,
    detail: spreadBps === null ? "no two-sided order book" : "spread " + round(spreadBps, 2) + " bp, max " + limits.maxSpreadBps + " bp",
  });

  checks.push({
    rule: "min_confidence",
    passed: proposal.confidence >= limits.minConfidence,
    detail: "confidence " + proposal.confidence + ", minimum " + limits.minConfidence,
  });

  checks.push({
    rule: "mainnet_opt_in",
    passed: mode !== "mainnet" || isMainnetAllowed(env),
    detail: mode !== "mainnet" ? "mode is " + mode : isMainnetAllowed(env) ? "mainnet enabled by " + MAINNET_OPT_IN_ENV : "mainnet is blocked unless " + MAINNET_OPT_IN_ENV + "=yes",
  });

  return {
    decision: checks.every((c) => c.passed) ? "PASS" : "REJECT",
    mode,
    notional: Number.isFinite(notional) ? round(notional) : 0,
    checks,
  };
}
