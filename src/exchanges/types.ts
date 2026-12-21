export const EXCHANGE_IDS = [
  "binance",
  "bybit",
  "okx",
  "bitget",
  "gateio",
  "kucoin",
  "coinbase",
  "kraken",
  "htx",
  "hyperliquid",
] as const;

export type ExchangeId = (typeof EXCHANGE_IDS)[number];

export interface ExchangeInfo {
  id: ExchangeId;
  name: string;
  /** Gloom exchange code used in tickers such as `BTC:BINANCE`. */
  code: string;
  /** npm package from Siebly that talks to this exchange. */
  sdk: string;
  hosts: readonly string[];
  /** Hours between funding settlements for the venue's main USDT or USD perpetual. */
  fundingIntervalHours: number;
  quoteCurrency: string;
}

export const EXCHANGES: Record<ExchangeId, ExchangeInfo> = {
  binance: { id: "binance", name: "Binance", code: "BINANCE", sdk: "binance", hosts: ["fapi.binance.com"], fundingIntervalHours: 8, quoteCurrency: "USDT" },
  bybit: { id: "bybit", name: "Bybit", code: "BYBIT", sdk: "bybit-api", hosts: ["api.bybit.com"], fundingIntervalHours: 8, quoteCurrency: "USDT" },
  okx: { id: "okx", name: "OKX", code: "OKX", sdk: "okx-api", hosts: ["www.okx.com"], fundingIntervalHours: 8, quoteCurrency: "USDT" },
  bitget: { id: "bitget", name: "Bitget", code: "BITGET", sdk: "bitget-api", hosts: ["api.bitget.com"], fundingIntervalHours: 8, quoteCurrency: "USDT" },
  gateio: { id: "gateio", name: "Gate.io", code: "GATEIO", sdk: "gateio-api", hosts: ["api.gateio.ws"], fundingIntervalHours: 8, quoteCurrency: "USDT" },
  kucoin: { id: "kucoin", name: "KuCoin", code: "KUCOIN", sdk: "kucoin-api", hosts: ["api-futures.kucoin.com"], fundingIntervalHours: 8, quoteCurrency: "USDT" },
  coinbase: { id: "coinbase", name: "Coinbase", code: "COINBASE", sdk: "coinbase-api", hosts: ["api.coinbase.com"], fundingIntervalHours: 1, quoteCurrency: "USD" },
  kraken: { id: "kraken", name: "Kraken", code: "KRAKEN", sdk: "@siebly/kraken-api", hosts: ["futures.kraken.com"], fundingIntervalHours: 1, quoteCurrency: "USD" },
  htx: { id: "htx", name: "HTX", code: "HTX", sdk: "@siebly/htx-api", hosts: ["api.hbdm.com"], fundingIntervalHours: 8, quoteCurrency: "USDT" },
  hyperliquid: { id: "hyperliquid", name: "Hyperliquid", code: "HYPERLIQUID", sdk: "@siebly/hyperliquid-api", hosts: ["api.hyperliquid.xyz"], fundingIntervalHours: 1, quoteCurrency: "USDC" },
};

export const ALL_HOSTS: readonly string[] = EXCHANGE_IDS.flatMap((id) => EXCHANGES[id].hosts);

export function isExchangeId(value: string): value is ExchangeId {
  return (EXCHANGE_IDS as readonly string[]).includes(value);
}

/** Perpetual futures ticker, normalised across venues. */
export interface PerpTicker {
  exchange: ExchangeId;
  /** Base asset, e.g. `BTC`. */
  symbol: string;
  /** Venue contract name, e.g. `BTCUSDT`, `BTC-USDT-SWAP`, `PF_XBTUSD`. */
  contract: string;
  last: number;
  /** Price 24 hours ago, when the venue reports it or it can be derived. */
  open24h?: number;
  change24hPct?: number;
  high24h?: number;
  low24h?: number;
  bid?: number;
  ask?: number;
  markPrice?: number;
  indexPrice?: number;
  /** 24h volume in the base asset, when the venue reports it that way. */
  volume24hBase?: number;
  fundingRate?: number;
  fundingIntervalHours: number;
  nextFundingTime?: number;
  /** Source timestamp in epoch milliseconds. */
  time: number;
}

export type BookLevel = readonly [price: number, size: number];

export interface OrderBook {
  exchange: ExchangeId;
  symbol: string;
  contract: string;
  /** Best bid first. */
  bids: BookLevel[];
  /** Best ask first. */
  asks: BookLevel[];
  time: number;
}

export interface FundingRate {
  exchange: ExchangeId;
  symbol: string;
  contract: string;
  /** Rate per settlement interval as a decimal (0.0001 = 0.01%). */
  fundingRate: number;
  intervalHours: number;
  /** fundingRate * (24 / intervalHours) * 365 * 100. */
  annualisedPct: number;
  markPrice?: number;
  indexPrice?: number;
  nextFundingTime?: number;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface AccountHolding {
  kind: "balance" | "position";
  symbol: string;
  /** Signed size: negative for short positions. */
  size: number;
  entryPrice?: number;
  markPrice?: number;
  marketValue?: number;
  unrealisedPnl?: number;
  currency: string;
}

export interface ExchangeFailure {
  exchange: ExchangeId;
  message: string;
}
