import { USDMClient as BinanceUsdmClient } from "binance";
import { RestClientV5 as BybitRest } from "bybit-api";
import { RestClient as OkxRest } from "okx-api";
import { RestClient as HyperliquidRest } from "@siebly/hyperliquid-api";
import { contractFor } from "./exchanges/symbols.js";
import { errorMessage } from "./exchanges/util.js";
import { isMainnetAllowed } from "./risk-gate.js";
import type { ExchangeId, ExecutionMode, ExecutionResult, RiskDecision, TradeProposal } from "./types.js";

export interface ExecutionCredentials {
  apiKey?: string;
  apiSecret?: string;
  passphrase?: string;
  /** Hyperliquid API wallet private key. */
  privateKey?: string;
}

export interface OrderExecutor {
  readonly exchange: ExchangeId;
  submitMarketOrder(proposal: TradeProposal, mode: "testnet" | "mainnet", credentials: ExecutionCredentials): Promise<{ orderId?: string; raw: unknown }>;
}

/** Reads exchange credentials from environment variables named CTA_<EXCHANGE>_*. */
export function credentialsFromEnv(exchange: ExchangeId, env: Record<string, string | undefined> = process.env): ExecutionCredentials {
  const prefix = "CTA_" + exchange.toUpperCase() + "_";
  return {
    apiKey: env[prefix + "API_KEY"],
    apiSecret: env[prefix + "API_SECRET"],
    passphrase: env[prefix + "PASSPHRASE"],
    privateKey: env[prefix + "PRIVATE_KEY"],
  };
}

function side(proposal: TradeProposal): "buy" | "sell" {
  return proposal.action === "sell" ? "sell" : "buy";
}

function requireKeys(c: ExecutionCredentials, exchange: ExchangeId): { apiKey: string; apiSecret: string } {
  if (!c.apiKey || !c.apiSecret) throw new Error("Set CTA_" + exchange.toUpperCase() + "_API_KEY and CTA_" + exchange.toUpperCase() + "_API_SECRET for " + exchange + " execution.");
  return { apiKey: c.apiKey, apiSecret: c.apiSecret };
}

export const binanceExecutor: OrderExecutor = {
  exchange: "binance",
  async submitMarketOrder(proposal, mode, credentials) {
    const { apiKey, apiSecret } = requireKeys(credentials, "binance");
    const client = new BinanceUsdmClient({ api_key: apiKey, api_secret: apiSecret, testnet: mode === "testnet" });
    const raw = await client.submitNewOrder({
      symbol: contractFor("binance", proposal.symbol),
      side: side(proposal) === "buy" ? "BUY" : "SELL",
      type: "MARKET",
      quantity: proposal.quantity,
    });
    return { orderId: String((raw as { orderId?: number | string }).orderId ?? ""), raw };
  },
};

export const bybitExecutor: OrderExecutor = {
  exchange: "bybit",
  async submitMarketOrder(proposal, mode, credentials) {
    const { apiKey, apiSecret } = requireKeys(credentials, "bybit");
    const client = new BybitRest({ key: apiKey, secret: apiSecret, testnet: mode === "testnet" });
    const raw = await client.submitOrder({
      category: "linear",
      symbol: contractFor("bybit", proposal.symbol),
      side: side(proposal) === "buy" ? "Buy" : "Sell",
      orderType: "Market",
      qty: String(proposal.quantity),
    });
    return { orderId: raw.result?.orderId, raw };
  },
};

export const okxExecutor: OrderExecutor = {
  exchange: "okx",
  async submitMarketOrder(proposal, mode, credentials) {
    const { apiKey, apiSecret } = requireKeys(credentials, "okx");
    if (!credentials.passphrase) throw new Error("Set CTA_OKX_PASSPHRASE for OKX execution.");
    // OKX demo trading uses the same REST host with the x-simulated-trading header.
    const client = new OkxRest({ apiKey, apiSecret, apiPass: credentials.passphrase, demoTrading: mode === "testnet" });
    const instId = contractFor("okx", proposal.symbol);
    const instrument = (await client.getInstruments({ instType: "SWAP", instId }))[0];
    const ctVal = Number(instrument?.ctVal);
    if (!Number.isFinite(ctVal) || ctVal <= 0) throw new Error("Could not read the OKX contract size for " + instId);
    const contracts = Math.floor(proposal.quantity / ctVal);
    if (contracts < 1) throw new Error("Quantity " + proposal.quantity + " is below one OKX contract (" + ctVal + " " + proposal.symbol + ").");
    const raw = await client.submitOrder({ instId, tdMode: "cross", side: side(proposal), ordType: "market", sz: String(contracts) });
    return { orderId: raw[0]?.ordId, raw };
  },
};

export const hyperliquidExecutor: OrderExecutor = {
  exchange: "hyperliquid",
  async submitMarketOrder(proposal, mode, credentials) {
    if (!credentials.privateKey) throw new Error("Set CTA_HYPERLIQUID_PRIVATE_KEY (an API wallet key) for Hyperliquid execution.");
    const client = new HyperliquidRest({ privateKey: credentials.privateKey, testnet: mode === "testnet" });
    const raw = await client.submitMarketOrder({ symbol: proposal.symbol, side: side(proposal), size: String(proposal.quantity) });
    return { raw };
  },
};

export const EXECUTORS: Partial<Record<ExchangeId, OrderExecutor>> = {
  binance: binanceExecutor,
  bybit: bybitExecutor,
  okx: okxExecutor,
  hyperliquid: hyperliquidExecutor,
};

export interface ExecuteOptions {
  mode: ExecutionMode;
  executors?: Partial<Record<ExchangeId, OrderExecutor>>;
  env?: Record<string, string | undefined>;
}

/**
 * Applies the gate result. Dry-run never sends an order. Mainnet is refused unless
 * CTA_ALLOW_MAINNET=yes is set, even if the gate was bypassed by a caller.
 */
export async function executeProposal(proposal: TradeProposal, risk: RiskDecision, options: ExecuteOptions): Promise<ExecutionResult> {
  const mode = options.mode;
  const env = options.env ?? process.env;
  if (proposal.action === "hold") return { status: "skipped", mode, detail: "Proposal is hold." };
  if (risk.decision !== "PASS") {
    const failed = risk.checks.filter((c) => !c.passed).map((c) => c.rule);
    return { status: "blocked", mode, detail: "Risk gate rejected the proposal: " + failed.join(", ") };
  }
  if (mode === "dry-run") {
    return {
      status: "dry-run",
      mode,
      detail: "Dry run: no order sent.",
      request: { exchange: proposal.exchange, symbol: proposal.symbol, side: proposal.action, type: "market", quantity: proposal.quantity },
    };
  }
  if (mode === "mainnet" && !isMainnetAllowed(env)) {
    return { status: "blocked", mode, detail: "Mainnet execution is disabled. Set CTA_ALLOW_MAINNET=yes to allow it." };
  }
  const executor = (options.executors ?? EXECUTORS)[proposal.exchange];
  if (!executor) {
    return { status: "blocked", mode, detail: "Order execution is not implemented for " + proposal.exchange + ". Analysis and dry run still work." };
  }
  try {
    const result = await executor.submitMarketOrder(proposal, mode, credentialsFromEnv(proposal.exchange, env));
    return { status: "submitted", mode, detail: "Market " + proposal.action + " submitted on " + proposal.exchange + " " + mode + ".", orderId: result.orderId };
  } catch (error) {
    return { status: "blocked", mode, detail: "Order submission failed: " + errorMessage(error) };
  }
}
