import type { Analyst, AnalystReport, MarketSnapshot } from "../types.js";
import { clamp, round, stanceFromScore } from "./indicators.js";

function depthWithin(levels: readonly (readonly [number, number])[], mid: number, bps: number, side: "bid" | "ask"): number {
  const limit = side === "bid" ? mid * (1 - bps / 10_000) : mid * (1 + bps / 10_000);
  return levels
    .filter(([price]) => (side === "bid" ? price >= limit : price <= limit))
    .reduce((sum, [price, size]) => sum + price * size, 0);
}

/** Order book microstructure: spread, depth imbalance near the mid, and top-of-book pressure. */
export class OrderBookAnalyst implements Analyst {
  readonly name = "orderbook";

  constructor(private readonly bandBps = 25) {}

  analyse(snapshot: MarketSnapshot): AnalystReport {
    const { bids, asks } = snapshot.orderBook;
    const bestBid = bids[0]?.[0];
    const bestAsk = asks[0]?.[0];
    if (bestBid === undefined || bestAsk === undefined || bestBid <= 0 || bestAsk <= 0) {
      return {
        analyst: this.name,
        stance: "neutral",
        score: 0,
        confidence: 0,
        summary: "Order book is empty on one or both sides.",
        metrics: { bestBid: bestBid ?? null, bestAsk: bestAsk ?? null },
        flags: ["empty order book"],
      };
    }
    const flags: string[] = [];
    const mid = (bestBid + bestAsk) / 2;
    const spreadBps = ((bestAsk - bestBid) / mid) * 10_000;
    const bidDepth = depthWithin(bids, mid, this.bandBps, "bid");
    const askDepth = depthWithin(asks, mid, this.bandBps, "ask");
    const imbalance = bidDepth + askDepth > 0 ? (bidDepth - askDepth) / (bidDepth + askDepth) : 0;
    const topBid = bids[0]![1] * bestBid;
    const topAsk = asks[0]![1] * bestAsk;
    const topImbalance = topBid + topAsk > 0 ? (topBid - topAsk) / (topBid + topAsk) : 0;

    if (spreadBps > 10) flags.push("spread " + round(spreadBps, 2) + " bp is wide");
    if (bidDepth + askDepth === 0) flags.push("no depth within " + this.bandBps + " bp of mid");

    const score = clamp(0.7 * imbalance + 0.3 * topImbalance);
    return {
      analyst: this.name,
      stance: stanceFromScore(score, 0.2),
      score: round(score),
      confidence: round(clamp(0.3 + Math.abs(imbalance) * 0.5, 0, 0.8) * (spreadBps > 10 ? 0.5 : 1), 3),
      summary: "Depth within " + this.bandBps + " bp leans " + (imbalance > 0.05 ? "to bids" : imbalance < -0.05 ? "to asks" : "neither way") + " (imbalance " + round(imbalance, 2) + "), spread " + round(spreadBps, 2) + " bp.",
      metrics: {
        bestBid,
        bestAsk,
        mid: round(mid, 6),
        spreadBps: round(spreadBps, 3),
        bidDepthQuote: round(bidDepth, 2),
        askDepthQuote: round(askDepth, 2),
        depthImbalance: round(imbalance, 4),
        topOfBookImbalance: round(topImbalance, 4),
      },
      flags,
    };
  }
}
