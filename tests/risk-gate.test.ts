import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_RISK_LIMITS, evaluateRiskGate } from "../src/risk-gate.js";
import type { TradeProposal } from "../src/types.js";
import { book, snapshot } from "./helpers.js";

function proposal(overrides: Partial<TradeProposal> = {}): TradeProposal {
  return { exchange: "binance", symbol: "BTC", action: "buy", score: 0.5, confidence: 0.6, quantity: 1, referencePrice: 100, leverage: 1, rationale: [], ...overrides };
}

const failed = (d: ReturnType<typeof evaluateRiskGate>) => d.checks.filter((c) => !c.passed).map((c) => c.rule);

describe("risk gate", () => {
  it("passes a small allowed order in dry-run", () => {
    const d = evaluateRiskGate(proposal(), snapshot(), "dry-run", DEFAULT_RISK_LIMITS, {});
    assert.equal(d.decision, "PASS");
    assert.equal(d.notional, 100);
  });

  it("rejects symbols outside the allow-list", () => {
    assert.deepEqual(failed(evaluateRiskGate(proposal({ symbol: "DOGE" }), snapshot(), "dry-run", DEFAULT_RISK_LIMITS, {})), ["symbol_allow_list"]);
  });

  it("rejects notional above the maximum", () => {
    assert.deepEqual(failed(evaluateRiskGate(proposal({ quantity: 3 }), snapshot(), "dry-run", DEFAULT_RISK_LIMITS, {})), ["max_order_notional"]);
  });

  it("rejects leverage above the maximum", () => {
    assert.deepEqual(failed(evaluateRiskGate(proposal({ leverage: 5 }), snapshot(), "dry-run", DEFAULT_RISK_LIMITS, {})), ["max_leverage"]);
  });

  it("rejects hold proposals, low confidence and wide spreads", () => {
    assert.ok(failed(evaluateRiskGate(proposal({ action: "hold", quantity: 0 }), snapshot(), "dry-run", DEFAULT_RISK_LIMITS, {})).includes("action_required"));
    assert.deepEqual(failed(evaluateRiskGate(proposal({ confidence: 0.1 }), snapshot(), "dry-run", DEFAULT_RISK_LIMITS, {})), ["min_confidence"]);
    assert.deepEqual(failed(evaluateRiskGate(proposal(), snapshot({ orderBook: book(5, 5, 99, 101) }), "dry-run", DEFAULT_RISK_LIMITS, {})), ["max_spread"]);
  });

  it("blocks mainnet unless CTA_ALLOW_MAINNET=yes", () => {
    assert.deepEqual(failed(evaluateRiskGate(proposal(), snapshot(), "mainnet", DEFAULT_RISK_LIMITS, {})), ["mainnet_opt_in"]);
    assert.equal(evaluateRiskGate(proposal(), snapshot(), "mainnet", DEFAULT_RISK_LIMITS, { CTA_ALLOW_MAINNET: "yes" }).decision, "PASS");
    assert.equal(evaluateRiskGate(proposal(), snapshot(), "testnet", DEFAULT_RISK_LIMITS, {}).decision, "PASS");
  });
});
