import { FundingAnalyst } from "./analysts/funding.js";
import { OrderBookAnalyst } from "./analysts/orderbook.js";
import { PriceAnalyst } from "./analysts/price.js";
import { RiskManagerAnalyst } from "./analysts/risk.js";
import { decide, type DecisionOptions } from "./decision.js";
import { executeProposal, type ExecuteOptions } from "./execution.js";
import { DEFAULT_RISK_LIMITS, evaluateRiskGate } from "./risk-gate.js";
import { liveSnapshotSource, type SnapshotSource } from "./snapshot.js";
import type { Analyst, AnalystReport, ExchangeId, ExecutionMode, PipelineResult, RiskLimits } from "./types.js";

export function defaultAnalysts(): Analyst[] {
  return [new PriceAnalyst(), new OrderBookAnalyst(), new FundingAnalyst(), new RiskManagerAnalyst()];
}

export interface PipelineOptions {
  exchange?: ExchangeId;
  mode?: ExecutionMode;
  analysts?: Analyst[];
  limits?: Partial<RiskLimits>;
  decision?: DecisionOptions;
  leverage?: number;
  source?: SnapshotSource;
  execution?: Omit<ExecuteOptions, "mode">;
}

export class TradingAgentsPipeline {
  readonly exchange: ExchangeId;
  readonly mode: ExecutionMode;
  readonly analysts: Analyst[];
  readonly limits: RiskLimits;
  private readonly source: SnapshotSource;
  private readonly decisionOptions: DecisionOptions;
  private readonly leverage: number;
  private readonly execution: Omit<ExecuteOptions, "mode">;

  constructor(options: PipelineOptions = {}) {
    this.exchange = options.exchange ?? "binance";
    this.mode = options.mode ?? "dry-run";
    this.analysts = options.analysts ?? defaultAnalysts();
    this.limits = { ...DEFAULT_RISK_LIMITS, ...options.limits };
    this.source = options.source ?? liveSnapshotSource;
    this.leverage = options.leverage ?? 1;
    this.decisionOptions = { targetNotional: this.limits.maxOrderNotional * 0.8, leverage: this.leverage, ...options.decision };
    this.execution = options.execution ?? {};
  }

  /** Runs the analysts only and returns their reports with the combined proposal. No execution. */
  async analyse(symbol: string): Promise<Pick<PipelineResult, "snapshot" | "reports" | "proposal">> {
    const snapshot = await this.source.load(this.exchange, symbol.toUpperCase());
    const reports: AnalystReport[] = [];
    for (const analyst of this.analysts) reports.push(await analyst.analyse(snapshot));
    const proposal = decide(snapshot, reports, this.decisionOptions);
    return { snapshot, reports, proposal };
  }

  /** Full run: analysis, deterministic risk gate, then execution according to the mode. */
  async run(symbol: string): Promise<PipelineResult> {
    const { snapshot, reports, proposal } = await this.analyse(symbol);
    const risk = evaluateRiskGate(proposal, snapshot, this.mode, this.limits, this.execution.env ?? process.env);
    const execution = await executeProposal(proposal, risk, { ...this.execution, mode: this.mode });
    return { snapshot, reports, proposal, risk, execution };
  }
}
