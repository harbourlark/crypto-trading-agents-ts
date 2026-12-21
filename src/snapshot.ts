import { ADAPTERS } from "./exchanges/exchanges.js";
import { errorMessage } from "./exchanges/util.js";
import type { ExchangeId, MarketSnapshot } from "./types.js";

export interface SnapshotSource {
  load(exchange: ExchangeId, symbol: string): Promise<MarketSnapshot>;
}

/** Loads ticker, order book, hourly candles and funding from public endpoints. No API keys. */
export const liveSnapshotSource: SnapshotSource = {
  async load(exchange, symbol) {
    const adapter = ADAPTERS[exchange];
    const warnings: string[] = [];
    const [ticker, orderBook] = await Promise.all([adapter.getTicker(symbol), adapter.getOrderBook(symbol, 20)]);
    const candles = await adapter.getHourlyCandles(symbol, 72).catch((error: unknown) => {
      warnings.push("candles: " + errorMessage(error));
      return [];
    });
    const funding = await adapter.getFunding([symbol]).then((rows) => rows[0] ?? null).catch((error: unknown) => {
      warnings.push("funding: " + errorMessage(error));
      return null;
    });
    if (candles.length === 0 && !warnings.some((w) => w.startsWith("candles"))) warnings.push("candles: none returned");
    return { exchange, symbol, fetchedAt: new Date().toISOString(), ticker, orderBook, candles, funding, warnings };
  },
};
