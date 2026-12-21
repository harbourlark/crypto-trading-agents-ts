import type { Analyst, AnalystReport, MarketSnapshot } from "../types.js";
import { realisedVolatilityPct, round } from "./indicators.js";

/** Risk manager: does not pick a direction. It reports volatility, spread and data gaps as flags. */
export class RiskManagerAnalyst implements Analyst {
  readonly name = "risk-manager";

  analyse(snapshot: MarketSnapshot): AnalystReport {
    const closes = snapshot.candles.map((c) => c.close);
    const vol = realisedVolatilityPct(closes);
    const bid = snapshot.orderBook.bids[0]?.[0];
    const ask = snapshot.orderBook.asks[0]?.[0];
    const spreadBps = bid && ask ? ((ask - bid) / ((ask + bid) / 2)) * 10_000 : null;
    const flags: string[] = [];
    if (vol !== null && vol > 1.5) flags.push("hourly realised volatility " + round(vol, 2) + "% is elevated");
    if (spreadBps !== null && spreadBps > 10) flags.push("spread " + round(spreadBps, 2) + " bp is wide");
    if (snapshot.candles.length === 0) flags.push("no candles, volatility unknown");
    for (const w of snapshot.warnings) flags.push("data warning: " + w);
    const high24 = snapshot.ticker.high24h;
    const low24 = snapshot.ticker.low24h;
    const range24hPct = high24 && low24 && low24 > 0 ? ((high24 - low24) / low24) * 100 : null;
    return {
      analyst: this.name,
      stance: "neutral",
      score: 0,
      confidence: vol === null ? 0.2 : 0.6,
      summary: (vol === null ? "Volatility unknown" : "Hourly realised volatility " + round(vol, 2) + "%") + (range24hPct === null ? "." : ", 24h range " + round(range24hPct, 2) + "%."),
      metrics: {
        hourlyVolatilityPct: vol === null ? null : round(vol, 4),
        spreadBps: spreadBps === null ? null : round(spreadBps, 3),
        range24hPct: range24hPct === null ? null : round(range24hPct, 3),
      },
      flags,
    };
  }
}
