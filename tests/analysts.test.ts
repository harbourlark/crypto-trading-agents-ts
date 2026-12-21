import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FundingAnalyst } from "../src/analysts/funding.js";
import { ema, realisedVolatilityPct, rsi, sma } from "../src/analysts/indicators.js";
import { OrderBookAnalyst } from "../src/analysts/orderbook.js";
import { PriceAnalyst } from "../src/analysts/price.js";
import { RiskManagerAnalyst } from "../src/analysts/risk.js";
import { book, candles, snapshot, trend } from "./helpers.js";

describe("indicators", () => {
  it("computes sma, ema and rsi", () => {
    assert.equal(sma([1, 2, 3, 4], 2), 3.5);
    assert.equal(sma([1], 2), null);
    const e = ema([1, 2, 3], 2);
    assert.equal(e.length, 3);
    assert.ok(e[2]! > e[1]!);
    assert.equal(rsi(trend(100, 1, 30)), 100);
    assert.equal(rsi(trend(100, -1, 30)), 0);
    assert.equal(rsi([1, 2], 14), null);
  });

  it("measures realised volatility", () => {
    assert.equal(realisedVolatilityPct([100, 100, 100, 100]), 0);
    assert.ok((realisedVolatilityPct(trend(100, 1, 10).map((v, i) => (i % 2 ? v * 1.01 : v))) ?? 0) > 0);
  });
});

describe("price analyst", () => {
  it("is bullish on a steady uptrend and bearish on a downtrend", () => {
    const up = new PriceAnalyst().analyse(snapshot({ candles: candles(trend(100, 0.3, 60)) }));
    const down = new PriceAnalyst().analyse(snapshot({ candles: candles(trend(100, -0.3, 60)) }));
    assert.equal(up.stance, "bullish");
    assert.ok(up.score > 0);
    assert.equal(down.stance, "bearish");
    assert.ok(down.score < 0);
  });

  it("falls back to the 24h change with few candles", () => {
    const r = new PriceAnalyst().analyse(snapshot({ candles: candles([100, 101]), ticker: { ...snapshot().ticker, change24hPct: 4 } }));
    assert.equal(r.stance, "bullish");
    assert.ok(r.flags.some((f) => f.includes("24 hourly candles")));
  });
});

describe("order book analyst", () => {
  it("reads bid-heavy depth as bullish and ask-heavy depth as bearish", () => {
    const bids = new OrderBookAnalyst().analyse(snapshot({ orderBook: book(50, 5) }));
    const asks = new OrderBookAnalyst().analyse(snapshot({ orderBook: book(5, 50) }));
    assert.equal(bids.stance, "bullish");
    assert.equal(asks.stance, "bearish");
  });

  it("handles an empty book", () => {
    const r = new OrderBookAnalyst().analyse(snapshot({ orderBook: { ...book(1, 1), bids: [] } }));
    assert.equal(r.confidence, 0);
    assert.deepEqual(r.flags, ["empty order book"]);
  });
});

describe("funding analyst", () => {
  it("leans bearish when funding is very positive and bullish when very negative", () => {
    const high = new FundingAnalyst().analyse(snapshot({ funding: { exchange: "binance", symbol: "BTC", contract: "BTCUSDT", fundingRate: 0.0012, intervalHours: 8, annualisedPct: 131 } }));
    const low = new FundingAnalyst().analyse(snapshot({ funding: { exchange: "hyperliquid", symbol: "BTC", contract: "BTC", fundingRate: -0.00015, intervalHours: 1, annualisedPct: -131 } }));
    assert.equal(high.stance, "bearish");
    assert.equal(low.stance, "bullish");
  });

  it("is neutral for ordinary funding and when funding is missing", () => {
    assert.equal(new FundingAnalyst().analyse(snapshot()).stance, "neutral");
    const missing = new FundingAnalyst().analyse(snapshot({ funding: null }));
    assert.equal(missing.score, 0);
    assert.deepEqual(missing.flags, ["funding unavailable"]);
  });
});

describe("risk manager", () => {
  it("flags wide spreads and data warnings without taking a side", () => {
    const r = new RiskManagerAnalyst().analyse(snapshot({ orderBook: book(5, 5, 99, 101), warnings: ["candles: timeout"] }));
    assert.equal(r.stance, "neutral");
    assert.equal(r.score, 0);
    assert.ok(r.flags.some((f) => f.includes("wide")));
    assert.ok(r.flags.some((f) => f.includes("timeout")));
  });
});
