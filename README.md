# crypto-trading-agents-ts

A multi-agent crypto market analysis framework in TypeScript. Four analyst agents read live perpetual futures data from public exchange endpoints through the [Siebly](https://siebly.io/) SDKs, a decision step combines their reports into one trade proposal, and a deterministic risk gate checks the proposal before anything can be executed. Execution is a dry run by default. Testnet execution is available for Binance, Bybit, OKX and Hyperliquid, and mainnet execution stays blocked unless you opt in explicitly.

The design follows the multi-agent "trading firm" layout of [TradingAgents](https://github.com/TauricResearch/TradingAgents), rebuilt in TypeScript for crypto perpetuals. This project is not affiliated with TradingAgents.

## Quickstart

```bash
git clone https://github.com/harbourlark/crypto-trading-agents-ts.git
cd crypto-trading-agents-ts
npm install
npm run build

# Analyst reports and a combined proposal, no execution
node dist/src/cli.js analyse BTC --exchange binance

# Analysis, risk gate and a dry run (the default mode)
node dist/src/cli.js run BTC --exchange hyperliquid
node dist/src/cli.js run ETH --exchange okx --json
```

Analysis needs no API keys. Node.js 20 or later.

## Architecture

```mermaid
flowchart LR
  subgraph Data["Public market data (keyless)"]
    SDK["Siebly SDKs<br/>binance, bybit-api, okx-api,<br/>hyperliquid-api + 6 more"]
  end
  SDK --> SNAP["MarketSnapshot<br/>ticker, L2 book,<br/>hourly candles, funding"]
  SNAP --> P["Price Analyst<br/>EMA trend, momentum, RSI"]
  SNAP --> O["Order Book Analyst<br/>spread, depth imbalance"]
  SNAP --> F["Funding and Basis Analyst<br/>funding per 8h, mark vs index"]
  SNAP --> R["Risk Manager<br/>volatility, spread, data gaps"]
  P --> D["Decision<br/>confidence-weighted score"]
  O --> D
  F --> D
  R -. flags lower confidence .-> D
  D --> PR["Trade proposal<br/>buy / sell / hold, size, leverage"]
  PR --> G{"Risk Gate<br/>allow-list, max notional,<br/>max leverage, spread,<br/>confidence, mainnet opt-in"}
  G -- REJECT --> B["blocked"]
  G -- PASS --> M{"Execution mode"}
  M -- "dry-run (default)" --> DR["order request only"]
  M -- testnet --> T["testnet / demo order"]
  M -- "mainnet (CTA_ALLOW_MAINNET=yes)" --> MN["mainnet order"]
```

### Analysts

| Analyst | Inputs | Output |
|---|---|---|
| Price | 72 hourly candles | EMA12 vs EMA26 trend, 24h momentum, RSI extremes. Falls back to the 24h change when candles are missing (Kraken has no candle adapter here). |
| Order book | 20 levels per side | Spread in basis points, bid vs ask depth within 25 bp of mid, top-of-book imbalance |
| Funding and basis | Current funding rate, mark and index price | Funding normalised to an 8h equivalent. Very positive funding leans bearish, very negative leans bullish. |
| Risk manager | Candles, book, data warnings | No direction. Reports hourly realised volatility, 24h range and flags that reduce the combined confidence. |

Each report has a stance, a score from -1 to 1, a confidence from 0 to 1, a summary, metrics and flags. Add your own analyst by implementing the `Analyst` interface and passing it in `analysts`. An analyst whose name is not `price`, `orderbook` or `funding` is shown in the rationale but does not change the score unless you give it a weight.

The analysts here are deterministic calculations, so the same snapshot always gives the same reports and tests do not need network access or model calls.

### Risk gate

The gate never calls an exchange. It checks every rule and reports each one:

| Rule | Default |
|---|---|
| `symbol_allow_list` | BTC, ETH, SOL |
| `max_order_notional` | 250 in quote currency |
| `max_leverage` | 2x |
| `max_spread` | 15 bp |
| `min_confidence` | 0.35 |
| `mainnet_opt_in` | mainnet blocked unless `CTA_ALLOW_MAINNET=yes` |

A hold proposal is rejected with `action_required` and nothing else is checked.

### Execution modes

| Mode | Behaviour |
|---|---|
| `dry-run` (default) | Prints the order that would be sent. Nothing leaves the machine. |
| `testnet` | Sends a market order to the exchange testnet (Binance, Bybit, Hyperliquid) or OKX demo trading, if the gate passed. |
| `mainnet` | Refused unless `CTA_ALLOW_MAINNET=yes` is set, both in the gate and again in the executor. |

Credentials are read from environment variables only: `CTA_BINANCE_API_KEY`, `CTA_BINANCE_API_SECRET`, `CTA_BYBIT_API_KEY`, `CTA_BYBIT_API_SECRET`, `CTA_OKX_API_KEY`, `CTA_OKX_API_SECRET`, `CTA_OKX_PASSPHRASE`, and `CTA_HYPERLIQUID_PRIVATE_KEY` (an API wallet key). When using exchange API keys for testnet or mainnet execution, always apply strict IP whitelists and grant each key only the minimum permissions needed for the required capabilities (never enable withdrawals). For the other six exchanges, analysis and dry runs work and testnet execution reports that order placement is not implemented.

## Exchanges

| Exchange | npm package | Analysis | Testnet execution | Docs |
|---|---|---|---|------|
| Binance | [`binance`](https://github.com/tiagosiebler/binance) | yes | yes, USD-M futures testnet | [docs.siebly.com/binance/](https://docs.siebly.com/binance/) |
| Bybit | [`bybit-api`](https://github.com/tiagosiebler/bybit-api) | yes | yes, testnet | [docs.siebly.com/bybit/](https://docs.siebly.com/bybit/) |
| OKX | [`okx-api`](https://github.com/tiagosiebler/okx-api) | yes | yes, demo trading | [docs.siebly.com/okx/](https://docs.siebly.com/okx/) |
| Hyperliquid | [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) | yes | yes, testnet | [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/) |
| Bitget | [`bitget-api`](https://github.com/tiagosiebler/bitget-api) | yes | dry run only | [docs.siebly.com/bitget/](https://docs.siebly.com/bitget/) |
| Gate.io | [`gateio-api`](https://github.com/tiagosiebler/gateio-api) | yes | dry run only | [docs.siebly.com/gateio/](https://docs.siebly.com/gateio/) |
| KuCoin | [`kucoin-api`](https://github.com/tiagosiebler/kucoin-api) | yes | dry run only | [docs.siebly.com/kucoin/](https://docs.siebly.com/kucoin/) |
| Coinbase | [`coinbase-api`](https://github.com/tiagosiebler/coinbase-api) | yes | dry run only | [docs.siebly.com/coinbase/](https://docs.siebly.com/coinbase/) |
| Kraken | [`@siebly/kraken-api`](https://github.com/sieblyio/kraken-api) | yes | dry run only | [docs.siebly.com/kraken/](https://docs.siebly.com/kraken/) |
| HTX | [`@siebly/htx-api`](https://github.com/sieblyio/htx-api) | yes | dry run only | [docs.siebly.com/htx/](https://docs.siebly.com/htx/) |

## Library API

```ts
import { TradingAgentsPipeline } from "crypto-trading-agents-ts";

const pipeline = new TradingAgentsPipeline({
  exchange: "bybit",
  mode: "dry-run",
  limits: { maxOrderNotional: 100, allowedSymbols: ["BTC", "ETH"] },
});

const result = await pipeline.run("BTC");
console.log(result.proposal.action, result.risk.decision, result.execution.status);
```

Pass a custom `source` to feed recorded snapshots, which is how the unit tests run without network access.

### Pure analytics subpath (`crypto-trading-agents-ts/analytics`)

Import the zero-network analytics helpers directly when aggregating proposals across exchanges or auditing risk gate decisions:

```ts
import {
  computeAnalystAgreement,
  rankVenuesByRiskScore,
  summariseMultiVenueProposals,
  summariseRiskGateAudit,
} from "crypto-trading-agents-ts/analytics";

const consensus = summariseMultiVenueProposals(results);
const ranked = rankVenuesByRiskScore(results);
const audit = summariseRiskGateAudit(results.map((r) => r.risk));
```

## CLI

```
crypto-trading-agents analyse <symbol> [--exchange binance] [--json]
crypto-trading-agents run <symbol> [--exchange binance] [--mode dry-run|testnet|mainnet] [--json]
crypto-trading-agents compare <symbol> [--exchanges hyperliquid,okx,kraken] [--json]
crypto-trading-agents exchanges

  --max-notional <n>   max order notional (default 250)
  --max-leverage <n>   max leverage (default 2)
  --leverage <n>       leverage requested by the proposal (default 1)
  --allow <list>       comma-separated symbol allow-list (default BTC,ETH,SOL)
```

## Development

```bash
npm run typecheck   # strict tsc --noEmit
npm test            # builds, then runs node --test
npm run smoke       # live keyless mainnet smoke check (Hyperliquid, OKX, Kraken)
```

## Disclaimer

This is software for research and testing. Analyst scores describe market data and are not trading advice. Test on testnet or in dry-run mode before connecting any account with funds.

## Links

- Siebly: [siebly.io](https://siebly.io/) and [siebly.com](https://siebly.com/)
- SDK documentation: [docs.siebly.com](https://docs.siebly.com/) and [Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/)
- Related: [hyperliquid-api-mcp](https://github.com/harbourlark/hyperliquid-api-mcp) and [crypto-exchange-mcp-server](https://github.com/harbourlark/crypto-exchange-mcp-server)

## Licence

MIT
