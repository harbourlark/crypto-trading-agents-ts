import {
  TradingAgentsPipeline,
  computeAnalystAgreement,
  rankVenuesByRiskScore,
  summariseMultiVenueProposals,
  summariseRiskGateAudit,
} from "./index.js";
import type { ExchangeId, PipelineResult } from "./types.js";

const VENUES: ExchangeId[] = ["hyperliquid", "okx", "kraken"];

async function runSmoke(): Promise<void> {
  const results: PipelineResult[] = [];
  for (const exchange of VENUES) {
    const pipeline = new TradingAgentsPipeline({ exchange, mode: "dry-run" });
    const res = await pipeline.run("BTC");
    if (res.snapshot.ticker.last <= 0) {
      throw new Error("Invalid ticker price on " + exchange);
    }
    const agreement = computeAnalystAgreement(res.reports);
    console.log(
      "PASS venue=" + exchange +
      " last=" + res.snapshot.ticker.last +
      " action=" + res.proposal.action +
      " risk=" + res.risk.decision +
      " stance=" + agreement.dominantStance,
    );
    results.push(res);
  }

  const summary = summariseMultiVenueProposals(results);
  const ranked = rankVenuesByRiskScore(results);
  const audit = summariseRiskGateAudit(results.map((r) => r.risk));

  if (summary.venueCount !== VENUES.length) {
    throw new Error("Expected " + VENUES.length + " venues in summary, got " + summary.venueCount);
  }
  if (ranked.length !== VENUES.length || ranked[0]!.rank !== 1) {
    throw new Error("Invalid venue risk ranking");
  }
  if (audit.totalDecisions !== VENUES.length) {
    throw new Error("Invalid risk gate audit count");
  }

  console.log(
    "PASS analytics venues=" + summary.venueCount +
    " consensus=" + summary.consensusAction +
    " dispBps=" + (summary.priceDispersionBps ?? "n/a") +
    " topVenue=" + ranked[0]!.exchange +
    " passRate=" + audit.passRate,
  );
  console.log("ALL SMOKE CHECKS PASSED");
}

runSmoke().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
