import type { Analyst, AnalystReport, MarketSnapshot } from "../types.js";
import { clamp, round } from "./indicators.js";

/**
 * Funding and basis. Strongly positive funding means longs pay shorts and positioning is crowded long,
 * which this analyst reads as a mild bearish lean, and the reverse for strongly negative funding.
 */
export class FundingAnalyst implements Analyst {
  readonly name = "funding";

  analyse(snapshot: MarketSnapshot): AnalystReport {
    const f = snapshot.funding;
    const mark = snapshot.ticker.markPrice ?? f?.markPrice;
    const index = snapshot.ticker.indexPrice ?? f?.indexPrice;
    const basisBps = mark !== undefined && index !== undefined && index > 0 ? ((mark - index) / index) * 10_000 : null;
    if (!f) {
      return {
        analyst: this.name,
        stance: "neutral",
        score: 0,
        confidence: 0,
        summary: "No funding rate available for this market.",
        metrics: { basisBps: basisBps === null ? null : round(basisBps, 3) },
        flags: ["funding unavailable"],
      };
    }
    // Normalise to an 8h-equivalent rate so 1h and 8h venues are comparable.
    const per8h = f.fundingRate * (8 / f.intervalHours);
    const flags: string[] = [];
    let score = 0;
    if (per8h > 0.0003) score = -clamp((per8h - 0.0003) / 0.0007, 0, 1) * 0.6;
    if (per8h < -0.0003) score = clamp((-per8h - 0.0003) / 0.0007, 0, 1) * 0.6;
    if (per8h > 0.001) flags.push("funding is very high: longs pay " + round(per8h * 100, 4) + "% per 8h");
    if (per8h < -0.001) flags.push("funding is very negative: shorts pay " + round(-per8h * 100, 4) + "% per 8h");
    if (basisBps !== null && Math.abs(basisBps) > 30) flags.push("mark is " + round(basisBps, 1) + " bp from index");

    return {
      analyst: this.name,
      stance: score > 0.1 ? "bullish" : score < -0.1 ? "bearish" : "neutral",
      score: round(score),
      confidence: round(clamp(0.2 + Math.abs(score), 0, 0.7), 3),
      summary: "Funding " + round(f.fundingRate * 100, 4) + "% per " + f.intervalHours + "h (" + round(f.annualisedPct, 2) + "% annualised)" + (basisBps === null ? "." : ", basis " + round(basisBps, 1) + " bp."),
      metrics: {
        fundingRate: f.fundingRate,
        intervalHours: f.intervalHours,
        fundingPer8h: round(per8h, 8),
        annualisedPct: round(f.annualisedPct, 3),
        basisBps: basisBps === null ? null : round(basisBps, 3),
      },
      flags,
    };
  }
}
