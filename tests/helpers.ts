import type { Candle, MarketSnapshot, OrderBook, PerpTicker } from "../src/types.js";

export function candles(closes: number[]): Candle[] {
  return closes.map((close, i) => ({ time: i * 3_600_000, open: close, high: close * 1.002, low: close * 0.998, close, volume: 100 }));
}

export function trend(start: number, stepPct: number, n: number): number[] {
  const out: number[] = [];
  let price = start;
  for (let i = 0; i < n; i++) {
    out.push(price);
    price *= 1 + stepPct / 100;
  }
  return out;
}

export function book(bidDepth: number, askDepth: number, bestBid = 99.95, bestAsk = 100.05): OrderBook {
  return {
    exchange: "binance",
    symbol: "BTC",
    contract: "BTCUSDT",
    bids: [[bestBid, bidDepth], [bestBid - 0.05, bidDepth]],
    asks: [[bestAsk, askDepth], [bestAsk + 0.05, askDepth]],
    time: 0,
  };
}

export function snapshot(overrides: Partial<MarketSnapshot> = {}): MarketSnapshot {
  const closes = overrides.candles?.map((c) => c.close);
  const last = closes?.at(-1) ?? 100;
  const ticker: PerpTicker = {
    exchange: "binance",
    symbol: "BTC",
    contract: "BTCUSDT",
    last,
    change24hPct: 0,
    markPrice: last,
    indexPrice: last,
    high24h: last * 1.02,
    low24h: last * 0.98,
    fundingIntervalHours: 8,
    time: 0,
    ...overrides.ticker,
  };
  return {
    exchange: "binance",
    symbol: "BTC",
    fetchedAt: new Date(0).toISOString(),
    ticker,
    orderBook: book(10, 10),
    candles: candles(trend(100, 0, 48)),
    funding: { exchange: "binance", symbol: "BTC", contract: "BTCUSDT", fundingRate: 0.0001, intervalHours: 8, annualisedPct: 10.95 },
    warnings: [],
    ...overrides,
  };
}
