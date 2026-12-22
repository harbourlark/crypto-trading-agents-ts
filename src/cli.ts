#!/usr/bin/env node
import { rankVenuesByRiskScore, summariseMultiVenueProposals } from "./analytics.js";
import { parseExchange, parseSymbol } from "./exchanges/symbols.js";
import { EXCHANGE_IDS } from "./exchanges/types.js";
import { errorMessage } from "./exchanges/util.js";
import { TradingAgentsPipeline } from "./pipeline.js";
import { DEFAULT_RISK_LIMITS } from "./risk-gate.js";
import type { ExchangeId, ExecutionMode, PipelineResult } from "./types.js";

const DEFAULT_COMPARE_EXCHANGES: ExchangeId[] = ["hyperliquid", "okx", "kraken"];

const HELP = [
  "crypto-trading-agents: multi-agent crypto analysis with a deterministic risk gate",
  "",
  "Usage:",
  "  crypto-trading-agents analyse <symbol> [--exchange binance] [--json]",
  "  crypto-trading-agents run <symbol> [--exchange binance] [--mode dry-run|testnet|mainnet] [--json]",
  "  crypto-trading-agents compare <symbol> [--exchanges hyperliquid,okx,kraken] [--json]",
  "  crypto-trading-agents exchanges",
  "",
  "Options:",
  "  --exchange <id>        " + EXCHANGE_IDS.join(", ") + " (default binance)",
  "  --exchanges <list>     comma-separated exchanges for compare (default " + DEFAULT_COMPARE_EXCHANGES.join(",") + ")",
  "  --mode <mode>          dry-run (default), testnet, or mainnet (mainnet needs CTA_ALLOW_MAINNET=yes)",
  "  --max-notional <n>     max order notional (default " + DEFAULT_RISK_LIMITS.maxOrderNotional + ")",
  "  --max-leverage <n>     max leverage (default " + DEFAULT_RISK_LIMITS.maxLeverage + ")",
  "  --leverage <n>         leverage requested by the proposal (default 1)",
  "  --allow <list>         comma-separated symbol allow-list (default " + DEFAULT_RISK_LIMITS.allowedSymbols.join(",") + ")",
  "  --json                 print the full result as JSON",
].join("\n");

interface Args {
  command: string;
  symbol?: string;
  flags: Record<string, string | boolean>;
}

export function parseArgs(argv: readonly string[]): Args {
  const [command = "help", ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  let symbol: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=", 2) as [string, string | undefined];
      if (inline !== undefined) flags[key] = inline;
      else if (key === "json" || key === "help") flags[key] = true;
      else flags[key] = rest[++i] ?? "";
    } else if (!symbol) {
      symbol = arg;
    }
  }
  return { command, symbol, flags };
}

function num(value: string | boolean | undefined, fallback: number): number {
  if (typeof value !== "string" || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error("Expected a number, got " + value);
  return n;
}

function printHuman(result: Awaited<ReturnType<TradingAgentsPipeline["run"]>> | Awaited<ReturnType<TradingAgentsPipeline["analyse"]>>): void {
  const { snapshot, reports, proposal } = result;
  console.log(snapshot.symbol + " perpetual on " + snapshot.exchange + " at " + snapshot.fetchedAt);
  console.log("Last " + snapshot.ticker.last + ", 24h " + (snapshot.ticker.change24hPct?.toFixed(2) ?? "n/a") + "%");
  console.log("");
  for (const r of reports) {
    console.log("  " + r.analyst.padEnd(13) + r.stance.padEnd(9) + " score " + String(r.score).padStart(7) + "  conf " + r.confidence + "  " + r.summary);
    for (const f of r.flags) console.log("    flag: " + f);
  }
  console.log("");
  console.log("Proposal: " + proposal.action.toUpperCase() + " " + proposal.quantity + " " + proposal.symbol + " (score " + proposal.score + ", confidence " + proposal.confidence + ", " + proposal.leverage + "x)");
  if ("risk" in result) {
    console.log("Risk gate (" + result.risk.mode + "): " + result.risk.decision + ", notional " + result.risk.notional);
    for (const c of result.risk.checks) console.log("  [" + (c.passed ? "PASS" : "FAIL") + "] " + c.rule + ": " + c.detail);
    console.log("Execution: " + result.execution.status + " - " + result.execution.detail);
  }
  if (snapshot.warnings.length > 0) {
    console.log("");
    console.log("Warnings:");
    for (const w of snapshot.warnings) console.log("  - " + w);
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.command === "help" || args.command === "--help" || args.command === "-h" || args.flags.help) {
    console.log(HELP);
    return 0;
  }
  if (args.command === "exchanges") {
    console.log(EXCHANGE_IDS.join("\n"));
    return 0;
  }
  if (args.command === "compare") {
    if (!args.symbol) {
      console.error("Missing symbol.\n\n" + HELP);
      return 2;
    }
    const symbol = parseSymbol(args.symbol).base;
    const rawList = typeof args.flags.exchanges === "string"
      ? args.flags.exchanges.split(",").map((s) => s.trim()).filter(Boolean)
      : DEFAULT_COMPARE_EXCHANGES;
    const exchanges: ExchangeId[] = [];
    for (const item of rawList) {
      const parsed = parseExchange(item);
      if (!parsed) {
        console.error("Unknown exchange: " + item);
        return 2;
      }
      if (!exchanges.includes(parsed)) exchanges.push(parsed);
    }
    if (exchanges.length === 0) {
      console.error("At least one exchange is required.");
      return 2;
    }
    const settled = await Promise.allSettled(
      exchanges.map((exchange) =>
        new TradingAgentsPipeline({
          exchange,
          mode: "dry-run",
          leverage: num(args.flags.leverage, 1),
          limits: {
            maxOrderNotional: num(args.flags["max-notional"], DEFAULT_RISK_LIMITS.maxOrderNotional),
            maxLeverage: num(args.flags["max-leverage"], DEFAULT_RISK_LIMITS.maxLeverage),
            ...(typeof args.flags.allow === "string"
              ? { allowedSymbols: args.flags.allow.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) }
              : {}),
          },
        }).run(symbol),
      ),
    );
    const successes: PipelineResult[] = [];
    const errors: Array<{ exchange: ExchangeId; error: string }> = [];
    settled.forEach((outcome, i) => {
      if (outcome.status === "fulfilled") successes.push(outcome.value);
      else errors.push({ exchange: exchanges[i]!, error: errorMessage(outcome.reason) });
    });
    if (successes.length === 0) {
      console.error("All exchanges failed: " + errors.map((e) => e.exchange + ": " + e.error).join("; "));
      return 1;
    }
    const summary = summariseMultiVenueProposals(successes);
    const ranking = rankVenuesByRiskScore(successes);
    if (args.flags.json) {
      console.log(JSON.stringify({ summary, ranking, errors }, null, 2));
      return 0;
    }
    console.log(symbol + " cross-venue comparison (" + summary.venueCount + " exchanges)");
    console.log("Consensus: " + summary.consensusAction.toUpperCase() + " (avg score " + summary.averageScore + ", weighted " + summary.weightedScore + ", price dispersion " + (summary.priceDispersionBps ?? "n/a") + " bps)");
    console.log("");
    for (const row of ranking) {
      const v = summary.venues.find((item) => item.exchange === row.exchange)!;
      console.log(
        "  #" + row.rank + " " + row.exchange.padEnd(12) +
        " " + row.action.toUpperCase().padEnd(5) +
        " score=" + String(v.score).padStart(7) +
        " conf=" + String(v.confidence).padEnd(6) +
        " spread=" + (v.spreadBps !== null ? v.spreadBps + "bps" : "n/a").padEnd(9) +
        " gate=" + (row.riskDecision ?? "n/a").padEnd(6) +
        " cleanliness=" + row.compositeScore,
      );
    }
    if (errors.length > 0) {
      console.log("");
      console.log("Skipped venues:");
      for (const e of errors) console.log("  - " + e.exchange + ": " + e.error);
    }
    return 0;
  }
  if (args.command !== "analyse" && args.command !== "analyze" && args.command !== "run") {
    console.error("Unknown command: " + args.command + "\n\n" + HELP);
    return 2;
  }
  if (!args.symbol) {
    console.error("Missing symbol.\n\n" + HELP);
    return 2;
  }
  const exchangeFlag = typeof args.flags.exchange === "string" ? args.flags.exchange : "binance";
  const exchange = parseExchange(exchangeFlag);
  if (!exchange) {
    console.error("Unknown exchange: " + exchangeFlag);
    return 2;
  }
  const modeFlag = typeof args.flags.mode === "string" ? args.flags.mode : "dry-run";
  if (modeFlag !== "dry-run" && modeFlag !== "testnet" && modeFlag !== "mainnet") {
    console.error("Unknown mode: " + modeFlag);
    return 2;
  }
  const mode: ExecutionMode = modeFlag;
  const symbol = parseSymbol(args.symbol).base;
  const pipeline = new TradingAgentsPipeline({
    exchange,
    mode,
    leverage: num(args.flags.leverage, 1),
    limits: {
      maxOrderNotional: num(args.flags["max-notional"], DEFAULT_RISK_LIMITS.maxOrderNotional),
      maxLeverage: num(args.flags["max-leverage"], DEFAULT_RISK_LIMITS.maxLeverage),
      ...(typeof args.flags.allow === "string" ? { allowedSymbols: args.flags.allow.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) } : {}),
    },
  });

  const result = args.command === "run" ? await pipeline.run(symbol) : await pipeline.analyse(symbol);
  if (args.flags.json) console.log(JSON.stringify(result, null, 2));
  else printHuman(result);
  return 0;
}

const invokedDirectly = process.argv[1] !== undefined && /cli\.(js|ts)$/.test(process.argv[1]);
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => {
      console.error("Error: " + errorMessage(error));
      process.exitCode = 1;
    },
  );
}
