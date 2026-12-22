import type {
  Action,
  AnalystReport,
  ExchangeId,
  MarketSnapshot,
  PipelineResult,
  RiskDecision,
  Stance,
  TradeProposal,
} from "./types.js";

export type VenueAnalysisResult =
  | PipelineResult
  | Pick<PipelineResult, "snapshot" | "reports" | "proposal">;

export interface AnalystAgreementSummary {
  totalAnalysts: number;
  directionalAnalysts: number;
  counts: Record<Stance, number>;
  dominantStance: Stance | "split";
  agreementRatio: number;
  meanScore: number;
  scoreRange: number;
  meanConfidence: number;
  totalFlags: number;
}

export interface MultiVenueProposalSummary {
  symbol: string | null;
  venueCount: number;
  consensusAction: Action | "split";
  actionCounts: Record<Action, number>;
  averageScore: number;
  averageConfidence: number;
  weightedScore: number;
  priceDispersionBps: number | null;
  fundingDispersionPct8h: number | null;
  bestVenueByConfidence: ExchangeId | null;
  tightestSpreadVenue: ExchangeId | null;
  venues: Array<{
    exchange: ExchangeId;
    action: Action;
    score: number;
    confidence: number;
    lastPrice: number;
    spreadBps: number | null;
    fundingRate8hPct: number | null;
    flagCount: number;
  }>;
}

export interface RankedVenueRisk {
  rank: number;
  exchange: ExchangeId;
  compositeScore: number;
  spreadBps: number | null;
  flagCount: number;
  warningCount: number;
  confidence: number;
  riskDecision: RiskDecision["decision"] | null;
  action: Action;
}

export interface RiskGateAuditSummary {
  totalDecisions: number;
  passed: number;
  rejected: number;
  passRate: number;
  approvedNotional: number;
  rejectedNotional: number;
  failedRuleCounts: Record<string, number>;
  mostFrequentFailure: string | null;
}

function round(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function orderBookSpreadBps(snapshot: MarketSnapshot): number | null {
  const bestBid = snapshot.orderBook.bids[0]?.[0];
  const bestAsk = snapshot.orderBook.asks[0]?.[0];
  if (bestBid === undefined || bestAsk === undefined || bestBid <= 0 || bestAsk <= 0) {
    return null;
  }
  const mid = (bestBid + bestAsk) / 2;
  if (mid <= 0) return null;
  return round(((bestAsk - bestBid) / mid) * 10_000, 3);
}

function funding8hPct(snapshot: MarketSnapshot): number | null {
  if (!snapshot.funding) return null;
  const interval = snapshot.funding.intervalHours > 0 ? snapshot.funding.intervalHours : 8;
  return round(snapshot.funding.fundingRate * (8 / interval) * 100, 5);
}

function totalReportFlags(reports: readonly AnalystReport[]): number {
  return reports.reduce((sum, r) => sum + r.flags.length, 0);
}

/**
 * Measures consensus, stance counts, and score dispersion across analyst reports.
 */
export function computeAnalystAgreement(reports: readonly AnalystReport[]): AnalystAgreementSummary {
  const counts: Record<Stance, number> = { bullish: 0, bearish: 0, neutral: 0 };
  if (reports.length === 0) {
    return {
      totalAnalysts: 0,
      directionalAnalysts: 0,
      counts,
      dominantStance: "neutral",
      agreementRatio: 0,
      meanScore: 0,
      scoreRange: 0,
      meanConfidence: 0,
      totalFlags: 0,
    };
  }

  let scoreSum = 0;
  let confSum = 0;
  let minScore = Infinity;
  let maxScore = -Infinity;

  for (const r of reports) {
    counts[r.stance] += 1;
    scoreSum += r.score;
    confSum += r.confidence;
    if (r.score < minScore) minScore = r.score;
    if (r.score > maxScore) maxScore = r.score;
  }

  const directional = counts.bullish + counts.bearish;
  let dominantStance: Stance | "split" = "neutral";
  let agreementRatio = 1;

  if (directional === 0) {
    dominantStance = "neutral";
    agreementRatio = 1;
  } else if (counts.bullish === counts.bearish) {
    dominantStance = "split";
    agreementRatio = round(counts.bullish / directional, 4);
  } else {
    dominantStance = counts.bullish > counts.bearish ? "bullish" : "bearish";
    agreementRatio = round(Math.max(counts.bullish, counts.bearish) / directional, 4);
  }

  return {
    totalAnalysts: reports.length,
    directionalAnalysts: directional,
    counts,
    dominantStance,
    agreementRatio,
    meanScore: round(scoreSum / reports.length, 4),
    scoreRange: round(maxScore - minScore, 4),
    meanConfidence: round(confSum / reports.length, 4),
    totalFlags: totalReportFlags(reports),
  };
}

/**
 * Aggregates multi-exchange pipeline analysis results into a cross-venue consensus view.
 */
export function summariseMultiVenueProposals(
  results: readonly VenueAnalysisResult[],
): MultiVenueProposalSummary {
  const actionCounts: Record<Action, number> = { buy: 0, sell: 0, hold: 0 };
  if (results.length === 0) {
    return {
      symbol: null,
      venueCount: 0,
      consensusAction: "hold",
      actionCounts,
      averageScore: 0,
      averageConfidence: 0,
      weightedScore: 0,
      priceDispersionBps: null,
      fundingDispersionPct8h: null,
      bestVenueByConfidence: null,
      tightestSpreadVenue: null,
      venues: [],
    };
  }

  let scoreSum = 0;
  let confSum = 0;
  let weightedNum = 0;
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let minFunding = Infinity;
  let maxFunding = -Infinity;
  let fundingCount = 0;

  let bestVenueByConfidence: ExchangeId | null = null;
  let bestConfidence = -1;
  let tightestSpreadVenue: ExchangeId | null = null;
  let tightestSpread = Infinity;

  const venues: MultiVenueProposalSummary["venues"] = [];

  for (const r of results) {
    const { proposal, snapshot, reports } = r;
    actionCounts[proposal.action] += 1;
    scoreSum += proposal.score;
    confSum += proposal.confidence;
    weightedNum += proposal.score * proposal.confidence;

    const last = snapshot.ticker.last;
    if (Number.isFinite(last) && last > 0) {
      if (last < minPrice) minPrice = last;
      if (last > maxPrice) maxPrice = last;
    }

    const spreadBps = orderBookSpreadBps(snapshot);
    if (spreadBps !== null && spreadBps < tightestSpread) {
      tightestSpread = spreadBps;
      tightestSpreadVenue = snapshot.exchange;
    }

    const fund8h = funding8hPct(snapshot);
    if (fund8h !== null) {
      fundingCount += 1;
      if (fund8h < minFunding) minFunding = fund8h;
      if (fund8h > maxFunding) maxFunding = fund8h;
    }

    if (proposal.confidence > bestConfidence) {
      bestConfidence = proposal.confidence;
      bestVenueByConfidence = snapshot.exchange;
    }

    venues.push({
      exchange: snapshot.exchange,
      action: proposal.action,
      score: round(proposal.score, 4),
      confidence: round(proposal.confidence, 4),
      lastPrice: last,
      spreadBps,
      fundingRate8hPct: fund8h,
      flagCount: totalReportFlags(reports),
    });
  }

  const maxActionCount = Math.max(actionCounts.buy, actionCounts.sell, actionCounts.hold);
  const topActions = (["buy", "sell", "hold"] as const).filter(
    (action) => actionCounts[action] === maxActionCount,
  );
  const consensusAction: Action | "split" = topActions.length === 1 ? topActions[0]! : "split";

  const midPrice = minPrice < Infinity && maxPrice > -Infinity ? (minPrice + maxPrice) / 2 : 0;
  const priceDispersionBps =
    results.length >= 2 && midPrice > 0 ? round(((maxPrice - minPrice) / midPrice) * 10_000, 3) : null;

  const fundingDispersionPct8h =
    fundingCount >= 2 ? round(maxFunding - minFunding, 5) : null;

  return {
    symbol: results[0]!.snapshot.symbol,
    venueCount: results.length,
    consensusAction,
    actionCounts,
    averageScore: round(scoreSum / results.length, 4),
    averageConfidence: round(confSum / results.length, 4),
    weightedScore: confSum > 0 ? round(weightedNum / confSum, 4) : 0,
    priceDispersionBps,
    fundingDispersionPct8h,
    bestVenueByConfidence,
    tightestSpreadVenue,
    venues,
  };
}

/**
 * Ranks exchanges by execution cleanliness: risk gate pass, tight spread, high confidence, and low flags/warnings.
 */
export function rankVenuesByRiskScore(
  results: readonly VenueAnalysisResult[],
): RankedVenueRisk[] {
  const scored = results.map((r) => {
    const spreadBps = orderBookSpreadBps(r.snapshot);
    const flagCount = totalReportFlags(r.reports);
    const warningCount = r.snapshot.warnings.length;
    const riskDecision: RiskDecision["decision"] | null = "risk" in r ? r.risk.decision : null;

    // Higher compositeScore is cleaner (0 to 100 scale).
    const base = 50 + r.proposal.confidence * 30;
    const spreadPenalty = spreadBps === null ? 15 : Math.min(25, spreadBps * 1.2);
    const flagPenalty = flagCount * 5 + warningCount * 6;
    const gateBonus = riskDecision === "PASS" ? 15 : riskDecision === "REJECT" ? -10 : 0;
    const compositeScore = round(Math.max(0, Math.min(100, base + gateBonus - spreadPenalty - flagPenalty)), 2);

    return {
      rank: 0,
      exchange: r.snapshot.exchange,
      compositeScore,
      spreadBps,
      flagCount,
      warningCount,
      confidence: round(r.proposal.confidence, 4),
      riskDecision,
      action: r.proposal.action,
    };
  });

  scored.sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    const aSpread = a.spreadBps ?? Infinity;
    const bSpread = b.spreadBps ?? Infinity;
    if (aSpread !== bSpread) return aSpread - bSpread;
    return a.exchange.localeCompare(b.exchange);
  });

  return scored.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

/**
 * Summarises a batch of deterministic risk gate decisions for auditability and tuning.
 */
export function summariseRiskGateAudit(
  decisions: readonly RiskDecision[],
): RiskGateAuditSummary {
  const failedRuleCounts: Record<string, number> = {};
  if (decisions.length === 0) {
    return {
      totalDecisions: 0,
      passed: 0,
      rejected: 0,
      passRate: 0,
      approvedNotional: 0,
      rejectedNotional: 0,
      failedRuleCounts,
      mostFrequentFailure: null,
    };
  }

  let passed = 0;
  let rejected = 0;
  let approvedNotional = 0;
  let rejectedNotional = 0;

  for (const d of decisions) {
    if (d.decision === "PASS") {
      passed += 1;
      approvedNotional += d.notional;
    } else {
      rejected += 1;
      rejectedNotional += d.notional;
    }
    for (const check of d.checks) {
      if (!check.passed) {
        failedRuleCounts[check.rule] = (failedRuleCounts[check.rule] ?? 0) + 1;
      }
    }
  }

  let mostFrequentFailure: string | null = null;
  let maxFailures = 0;
  for (const [rule, count] of Object.entries(failedRuleCounts)) {
    if (count > maxFailures) {
      maxFailures = count;
      mostFrequentFailure = rule;
    }
  }

  return {
    totalDecisions: decisions.length,
    passed,
    rejected,
    passRate: round(passed / decisions.length, 4),
    approvedNotional: round(approvedNotional, 2),
    rejectedNotional: round(rejectedNotional, 2),
    failedRuleCounts,
    mostFrequentFailure,
  };
}
