import { EXCHANGES, EXCHANGE_IDS, isExchangeId, type ExchangeId } from "./types.js";

export interface ParsedSymbol {
  /** Upper-case base asset, e.g. `BTC`. */
  base: string;
  /** Venue named by a `:EXCHANGE` suffix or by the Gloom exchange argument. */
  exchange?: ExchangeId;
}

const QUOTE_SUFFIXES = ["USDT", "USDC", "USD", "PERP"];

const ALIASES: Record<string, ExchangeId> = {
  binance: "binance",
  bybit: "bybit",
  okx: "okx",
  okex: "okx",
  bitget: "bitget",
  gate: "gateio",
  gateio: "gateio",
  "gate.io": "gateio",
  kucoin: "kucoin",
  coinbase: "coinbase",
  kraken: "kraken",
  htx: "htx",
  huobi: "htx",
  hyperliquid: "hyperliquid",
  hl: "hyperliquid",
};

export function parseExchange(value: string | undefined | null): ExchangeId | undefined {
  if (!value) return undefined;
  const key = value.trim().toLowerCase().replace(/[\s_-]/g, "");
  return ALIASES[key] ?? (isExchangeId(key) ? key : undefined);
}

/**
 * Accepts `BTC`, `BTCUSDT`, `BTC-USDT`, `BTC/USD`, `BTC-USD-PERP`, `$BTC`,
 * `BTC:BINANCE` and Gloom's separate exchange argument.
 */
export function parseSymbol(input: string, exchange?: string): ParsedSymbol {
  let text = input.trim().toUpperCase().replace(/^\$/, "");
  let venue = parseExchange(exchange);
  const colon = text.lastIndexOf(":");
  if (colon > 0) {
    const suffixVenue = parseExchange(text.slice(colon + 1));
    if (suffixVenue) {
      venue = suffixVenue;
      text = text.slice(0, colon);
    }
  }
  text = text.replace(/[-_/]/g, "");
  // Strip stacked suffixes such as BTCUSDPERP or BTC-USDT-SWAP.
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const suffix of [...QUOTE_SUFFIXES, "SWAP"]) {
      if (text.length > suffix.length && text.endsWith(suffix)) {
        text = text.slice(0, -suffix.length);
        stripped = true;
        break;
      }
    }
  }
  if (text === "XBT") text = "BTC";
  if (!/^[A-Z0-9]{1,20}$/.test(text)) throw new Error(`"${input}" is not a crypto symbol this plugin understands.`);
  return venue ? { base: text, exchange: venue } : { base: text };
}

/** Venue contract name for a base asset. */
export function contractFor(exchange: ExchangeId, base: string): string {
  const b = base.toUpperCase();
  const xbt = b === "BTC" ? "XBT" : b;
  switch (exchange) {
    case "binance":
    case "bybit":
    case "bitget":
      return `${b}USDT`;
    case "okx":
      return `${b}-USDT-SWAP`;
    case "gateio":
      return `${b}_USDT`;
    case "kucoin":
      return `${xbt}USDTM`;
    case "kraken":
      return `PF_${xbt}USD`;
    case "htx":
      return `${b}-USDT`;
    case "hyperliquid":
      return b;
    case "coinbase":
      return b;
  }
}

const CODE_TO_EXCHANGE = new Map<string, ExchangeId>(EXCHANGE_IDS.map((id) => [EXCHANGES[id].code, id]));

export function exchangeFromCode(code: string | undefined): ExchangeId | undefined {
  if (!code) return undefined;
  return CODE_TO_EXCHANGE.get(code.toUpperCase()) ?? parseExchange(code);
}
