import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeAnalystAgreement,
  rankVenuesByRiskScore,
  summariseMultiVenueProposals,
  summariseRiskGateAudit,
} from "../src/analytics.js";
import { parseArgs } from "../src/cli.js";
import { TradingAgentsPipeline } from "../src/pipeline.js";
import type { AnalystReport, ExchangeId, MarketSnapshot, RiskDecision } from "../src/types.js";
import { book, candles, snapshot, trend } from "./helpers.js";

function venueSource(overridesByExchange: Partial<Record<ExchangeId, Partial<MarketSnapshot>>>) {
  return {
    async load(exchange: ExchangeId, symbol: string): Promise<MarketSnapshot> {
      const ov = overridesByExchange[exchange] ?? {};
      const base = snapshot(ov);
      return {
        ...base,
        exchange,
        symbol,
        ticker: { ...base.ticker, exchange, symbol, ...(ov.ticker ?? {}) },
        orderBook: { ...base.orderBook, exchange, symbol, ...(ov.orderBook ?? {}) },
        funding: base.funding ? { ...base.funding, exchange, symbol } : null,
      };
    },
  };
}

describe("analytics subpath", () => {
  it("computeAnalystAgreement summarises bullish consensus and flags", () => {
    const reports: AnalystReport[] = [
      { analyst: "price", stance: "bullish", score: 0.6, confidence: 0.8, summary: "up", metrics: {}, flags: [] },
      { analyst: "orderbook", stance: "bullish", score: 0.4, confidence: 0.7, summary: "bids", metrics: {}, flags: [] },
      { analyst: "funding", stance: "neutral", score: 0.0, confidence: 0.5, summary: "flat", metrics: {}, flags: [] },
      { analyst: "risk", stance: "neutral", score: 0.0, confidence: 0.9, summary: "ok", metrics: {}, flags: ["wide_spread"] },
    ];
    const summary = computeAnalystAgreement(reports);
    assert.equal(summary.totalAnalysts, 4);
    assert.equal(summary.directionalAnalysts, 2);
    assert.equal(summary.dominantStance, "bullish");
    assert.equal(summary.agreementRatio, 1);
    assert.equal(summary.totalFlags, 1);
    assert.equal(summary.scoreRange, 0.6);
  });

  it("computeAnalystAgreement detects split directional analysts", () => {
    const reports: AnalystReport[] = [
      { analyst: "price", stance: "bullish", score: 0.5, confidence: 0.8, summary: "up", metrics: {}, flags: [] },
      { analyst: "orderbook", stance: "bearish", score: -0.5, confidence: 0.8, summary: "asks", metrics: {}, flags: [] },
    ];
    const summary = computeAnalystAgreement(reports);
    assert.equal(summary.dominantStance, "split");
    assert.equal(summary.agreementRatio, 0.5);
    assert.equal(summary.scoreRange, 1);
  });

  it("summariseMultiVenueProposals aggregates consensus, dispersion and tightest spread", async () => {
    const source = venueSource({
      hyperliquid: {
        candles: candles(trend(100, 0.4, 48)),
        orderBook: book(40, 10, 119.99, 120.01),
        ticker: { exchange: "hyperliquid", symbol: "BTC", contract: "BTC", last: 120, change24hPct: 4, markPrice: 120, indexPrice: 120, high24h: 122, low24h: 115, fundingIntervalHours: 1, time: 0 },
      },
      okx: {
        candles: candles(trend(100, 0.4, 48)),
        orderBook: book(30, 10, 120.05, 120.15),
        ticker: { exchange: "okx", symbol: "BTC", contract: "BTC-USDT-SWAP", last: 120.1, change24hPct: 4, markPrice: 120.1, indexPrice: 120.1, high24h: 122, low24h: 115, fundingIntervalHours: 8, time: 0 },
      },
      kraken: {
        candles: [],
        orderBook: book(20, 10, 119.8, 120.4),
        ticker: { exchange: "kraken", symbol: "BTC", contract: "PF_XBTUSD", last: 120.2, change24hPct: 4, markPrice: 120.2, indexPrice: 120.2, high24h: 122, low24h: 115, fundingIntervalHours: 1, time: 0 },
        warnings: ["candles unavailable"],
      },
    });

    const venues: ExchangeId[] = ["hyperliquid", "okx", "kraken"];
    const results = await Promise.all(
      venues.map((exchange) => new TradingAgentsPipeline({ exchange, source }).run("BTC")),
    );

    const summary = summariseMultiVenueProposals(results);
    assert.equal(summary.symbol, "BTC");
    assert.equal(summary.venueCount, 3);
    assert.equal(summary.tightestSpreadVenue, "hyperliquid");
    assert.ok(summary.priceDispersionBps !== null && summary.priceDispersionBps > 10);

    const ranked = rankVenuesByRiskScore(results);
    assert.equal(ranked.length, 3);
    assert.equal(ranked[0]!.rank, 1);
    assert.equal(ranked[0]!.exchange, "hyperliquid");
    assert.ok(ranked[0]!.compositeScore >= ranked[2]!.compositeScore);
  });

  it("summariseRiskGateAudit counts pass rate, notional and most frequent failure", () => {
    const decisions: RiskDecision[] = [
      {
        decision: "PASS",
        mode: "dry-run",
        notional: 200,
        checks: [{ rule: "max_spread", passed: true, detail: "ok" }],
      },
      {
        decision: "REJECT",
        mode: "dry-run",
        notional: 500,
        checks: [
          { rule: "max_order_notional", passed: false, detail: "too big" },
          { rule: "max_spread", passed: false, detail: "too wide" },
        ],
      },
      {
        decision: "REJECT",
        mode: "dry-run",
        notional: 150,
        checks: [{ rule: "max_spread", passed: false, detail: "too wide" }],
      },
    ];
    const audit = summariseRiskGateAudit(decisions);
    assert.equal(audit.totalDecisions, 3);
    assert.equal(audit.passed, 1);
    assert.equal(audit.rejected, 2);
    assert.equal(audit.approvedNotional, 200);
    assert.equal(audit.rejectedNotional, 650);
    assert.equal(audit.mostFrequentFailure, "max_spread");
    assert.equal(audit.failedRuleCounts.max_spread, 2);
  });

  it("CLI parseArgs supports compare command with --exchanges", () => {
    const parsed = parseArgs(["compare", "ETH", "--exchanges", "hyperliquid,okx,kraken", "--json"]);
    assert.equal(parsed.command, "compare");
    assert.equal(parsed.symbol, "ETH");
    assert.equal(parsed.flags.exchanges, "hyperliquid,okx,kraken");
    assert.equal(parsed.flags.json, true);
  });
});
