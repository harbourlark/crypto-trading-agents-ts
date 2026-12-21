import type { Analyst, AnalystReport, MarketSnapshot } from "../types.js";
import { clamp, ema, round, rsi, sma, stanceFromScore } from "./indicators.js";

/** Trend and momentum from hourly candles, with the 24h change as a fallback when candles are missing. */
export class PriceAnalyst implements Analyst {
  readonly name = "price";

  analyse(snapshot: MarketSnapshot): AnalystReport {
    const closes = snapshot.candles.map((c) => c.close).filter((c) => Number.isFinite(c) && c > 0);
    const flags: string[] = [];
    const metrics: Record<string, number | string | null> = {
      last: snapshot.ticker.last,
      change24hPct: snapshot.ticker.change24hPct ?? null,
      candles: closes.length,
    };

    if (closes.length < 24) {
      flags.push("fewer than 24 hourly candles; using the 24h change only");
      const change = snapshot.ticker.change24hPct ?? 0;
      const score = clamp(change / 5);
      return {
        analyst: this.name,
        stance: stanceFromScore(score),
        score: round(score),
        confidence: 0.3,
        summary: "24h change " + round(change, 2) + "% with limited candle history.",
        metrics,
        flags,
      };
    }

    const fast = ema(closes, 12).at(-1)!;
    const slow = ema(closes, 26).at(-1)!;
    const sma24 = sma(closes, 24)!;
    const rsi14 = rsi(closes, 14);
    const last = closes.at(-1)!;
    const momentum24 = ((last - closes.at(-24)!) / closes.at(-24)!) * 100;

    const trend = clamp(((fast - slow) / slow) * 100 / 1.5);
    const momentum = clamp(momentum24 / 4);
    let score = 0.6 * trend + 0.4 * momentum;
    if (rsi14 !== null && rsi14 >= 75) {
      flags.push("RSI " + round(rsi14, 1) + " is stretched on the upside");
      score -= 0.15;
    }
    if (rsi14 !== null && rsi14 <= 25) {
      flags.push("RSI " + round(rsi14, 1) + " is stretched on the downside");
      score += 0.15;
    }
    score = clamp(score);

    Object.assign(metrics, {
      ema12: round(fast, 4),
      ema26: round(slow, 4),
      sma24: round(sma24, 4),
      rsi14: rsi14 === null ? null : round(rsi14, 2),
      momentum24hPct: round(momentum24, 3),
    });

    return {
      analyst: this.name,
      stance: stanceFromScore(score),
      score: round(score),
      confidence: round(clamp(0.4 + Math.abs(score) * 0.5, 0, 1), 3),
      summary: "EMA12 is " + (fast >= slow ? "above" : "below") + " EMA26, 24h momentum " + round(momentum24, 2) + "%" + (rsi14 === null ? "." : ", RSI " + round(rsi14, 1) + "."),
      metrics,
      flags,
    };
  }
}
