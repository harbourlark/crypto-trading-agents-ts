import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide } from "../src/decision.js";
import { credentialsFromEnv, executeProposal, type OrderExecutor } from "../src/execution.js";
import { TradingAgentsPipeline, defaultAnalysts } from "../src/pipeline.js";
import type { SnapshotSource } from "../src/snapshot.js";
import type { ExchangeId, MarketSnapshot, RiskDecision, TradeProposal } from "../src/types.js";
import { parseArgs } from "../src/cli.js";
import { book, candles, snapshot, trend } from "./helpers.js";

const bullish: SnapshotSource = {
  async load(exchange: ExchangeId, symbol: string): Promise<MarketSnapshot> {
    return snapshot({ exchange, symbol, candles: candles(trend(100, 0.3, 60)), orderBook: book(40, 5) });
  },
};

const pass: RiskDecision = { decision: "PASS", mode: "dry-run", notional: 100, checks: [] };
const buy: TradeProposal = { exchange: "binance", symbol: "BTC", action: "buy", score: 0.5, confidence: 0.6, quantity: 1, referencePrice: 100, leverage: 1, rationale: [] };

describe("decision", () => {
  it("proposes buy when price and book agree upwards", async () => {
    const snap = await bullish.load("binance", "BTC");
    const reports = await Promise.all(defaultAnalysts().map((a) => a.analyse(snap)));
    const p = decide(snap, reports);
    assert.equal(p.action, "buy");
    assert.ok(p.quantity > 0);
  });

  it("holds on a flat market", async () => {
    const snap = snapshot();
    const reports = await Promise.all(defaultAnalysts().map((a) => a.analyse(snap)));
    const p = decide(snap, reports);
    assert.equal(p.action, "hold");
    assert.equal(p.quantity, 0);
  });
});

describe("execution", () => {
  it("dry run never calls an executor", async () => {
    let called = 0;
    const executor: OrderExecutor = { exchange: "binance", async submitMarketOrder() { called++; return { raw: null }; } };
    const r = await executeProposal(buy, pass, { mode: "dry-run", executors: { binance: executor }, env: {} });
    assert.equal(r.status, "dry-run");
    assert.equal(called, 0);
  });

  it("does not execute when the gate rejects", async () => {
    let called = 0;
    const executor: OrderExecutor = { exchange: "binance", async submitMarketOrder() { called++; return { raw: null }; } };
    const r = await executeProposal(buy, { ...pass, decision: "REJECT", checks: [{ rule: "max_order_notional", passed: false, detail: "" }] }, { mode: "testnet", executors: { binance: executor }, env: {} });
    assert.equal(r.status, "blocked");
    assert.equal(called, 0);
  });

  it("submits on testnet through the executor when the gate passes", async () => {
    const seen: string[] = [];
    const executor: OrderExecutor = { exchange: "binance", async submitMarketOrder(_p, mode) { seen.push(mode); return { orderId: "42", raw: null }; } };
    const r = await executeProposal(buy, pass, { mode: "testnet", executors: { binance: executor }, env: {} });
    assert.equal(r.status, "submitted");
    assert.equal(r.orderId, "42");
    assert.deepEqual(seen, ["testnet"]);
  });

  it("refuses mainnet without the opt-in even if the gate passed", async () => {
    let called = 0;
    const executor: OrderExecutor = { exchange: "binance", async submitMarketOrder() { called++; return { raw: null }; } };
    const r = await executeProposal(buy, pass, { mode: "mainnet", executors: { binance: executor }, env: {} });
    assert.equal(r.status, "blocked");
    assert.equal(called, 0);
  });

  it("blocks execution on exchanges without an executor", async () => {
    const r = await executeProposal({ ...buy, exchange: "kraken" }, pass, { mode: "testnet", env: {} });
    assert.equal(r.status, "blocked");
    assert.match(r.detail, /not implemented for kraken/);
  });

  it("reads credentials from CTA_<EXCHANGE>_* variables", () => {
    assert.deepEqual(credentialsFromEnv("okx", { CTA_OKX_API_KEY: "k", CTA_OKX_API_SECRET: "s", CTA_OKX_PASSPHRASE: "p" }), { apiKey: "k", apiSecret: "s", passphrase: "p", privateKey: undefined });
  });
});

describe("pipeline", () => {
  it("defaults to dry-run and runs end to end on a fake source", async () => {
    const pipeline = new TradingAgentsPipeline({ source: bullish, execution: { env: {} } });
    assert.equal(pipeline.mode, "dry-run");
    const result = await pipeline.run("btc");
    assert.equal(result.reports.length, 4);
    assert.equal(result.proposal.action, "buy");
    assert.equal(result.risk.decision, "PASS");
    assert.equal(result.execution.status, "dry-run");
  });

  it("blocks a symbol outside the allow-list", async () => {
    const pipeline = new TradingAgentsPipeline({ source: bullish, execution: { env: {} } });
    const result = await pipeline.run("DOGE");
    assert.equal(result.risk.decision, "REJECT");
    assert.equal(result.execution.status, "blocked");
  });
});

describe("cli args", () => {
  it("parses commands, symbols and flags", () => {
    assert.deepEqual(parseArgs(["run", "BTC", "--exchange", "okx", "--json"]), { command: "run", symbol: "BTC", flags: { exchange: "okx", json: true } });
    assert.deepEqual(parseArgs(["analyse", "ETH", "--mode=testnet"]).flags, { mode: "testnet" });
  });
});
