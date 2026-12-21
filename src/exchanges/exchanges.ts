import { USDMClient as BinanceUsdmClient } from "binance";
import { RestClientV5 as BybitRest } from "bybit-api";
import { RestClient as OkxRest } from "okx-api";
import { RestClientV2 as BitgetRest } from "bitget-api";
import { RestClient as GateRest } from "gateio-api";
import { FuturesClient as KucoinFutures } from "kucoin-api";
import { CBAdvancedTradeClient as CoinbaseAdvanced } from "coinbase-api";
import { DerivativesClient as KrakenDerivatives } from "@siebly/kraken-api";
import { FuturesClient as HtxFutures } from "@siebly/htx-api";
import { RestClient as HyperliquidRest } from "@siebly/hyperliquid-api";
import { contractFor } from "./symbols.js";
import { EXCHANGES, type Candle, type ExchangeId, type FundingRate, type OrderBook, type PerpTicker } from "./types.js";
import { TtlCache, annualisePct, normaliseBook, requireNum, toNum } from "./util.js";

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export interface MarketAdapter {
  readonly id: ExchangeId;
  getTicker(base: string): Promise<PerpTicker>;
  getOrderBook(base: string, depth: number): Promise<OrderBook>;
  getFunding(bases: readonly string[]): Promise<FundingRate[]>;
  /** Hourly candles, oldest first. */
  getHourlyCandles(base: string, hours: number): Promise<Candle[]>;
}

const clients = {
  binance: undefined as BinanceUsdmClient | undefined,
  bybit: undefined as BybitRest | undefined,
  okx: undefined as OkxRest | undefined,
  bitget: undefined as BitgetRest | undefined,
  gateio: undefined as GateRest | undefined,
  kucoin: undefined as KucoinFutures | undefined,
  coinbase: undefined as CoinbaseAdvanced | undefined,
  kraken: undefined as KrakenDerivatives | undefined,
  htx: undefined as HtxFutures | undefined,
  hyperliquid: undefined as HyperliquidRest | undefined,
};

const getBinanceClient = (): BinanceUsdmClient => (clients.binance ??= new BinanceUsdmClient());
const getBybitClient = (): BybitRest => (clients.bybit ??= new BybitRest());
const getOkxClient = (): OkxRest => (clients.okx ??= new OkxRest());
const getBitgetClient = (): BitgetRest => (clients.bitget ??= new BitgetRest());
const getGateClient = (): GateRest => (clients.gateio ??= new GateRest());
const getKucoinClient = (): KucoinFutures => (clients.kucoin ??= new KucoinFutures());
const getCoinbaseClient = (): CoinbaseAdvanced => (clients.coinbase ??= new CoinbaseAdvanced());
const getKrakenClient = (): KrakenDerivatives => (clients.kraken ??= new KrakenDerivatives());
const getHtxClient = (): HtxFutures => (clients.htx ??= new HtxFutures());
const getHyperliquidClient = (): HyperliquidRest => (clients.hyperliquid ??= new HyperliquidRest());

const cache = new TtlCache<unknown>(4000);

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  return cache.get(key, load) as Promise<T>;
}

export function clearMarketCache(): void {
  cache.clear();
}

function funding(exchange: ExchangeId, base: string, contract: string, rate: number, extra: Partial<FundingRate> = {}): FundingRate {
  const intervalHours = extra.intervalHours ?? EXCHANGES[exchange].fundingIntervalHours;
  return {
    exchange,
    symbol: base,
    contract,
    fundingRate: rate,
    intervalHours,
    annualisedPct: annualisePct(rate, intervalHours),
    ...extra,
  };
}

function pctFromOpen(last: number, open: number | undefined): number | undefined {
  return open !== undefined && open > 0 ? ((last - open) / open) * 100 : undefined;
}

// ---------------------------------------------------------------- Binance

const binance: MarketAdapter = {
  id: "binance",
  async getTicker(base) {
    const contract = contractFor("binance", base);
    const client = getBinanceClient();
    const [stats, mark, bookTicker] = await Promise.all([
      client.get24hrChangeStatistics({ symbol: contract }),
      cached("binance:marks", () => client.getMarkPrice()).catch(() => []),
      client.getSymbolOrderBookTicker({ symbol: contract }).catch(() => null),
    ]);
    const bt = Array.isArray(bookTicker) ? bookTicker[0] : bookTicker;
    const m = mark.find((row) => row.symbol === contract);
    const last = requireNum(stats.lastPrice, "Binance last price");
    return {
      exchange: "binance",
      symbol: base,
      contract,
      last,
      open24h: toNum(stats.openPrice),
      change24hPct: toNum(stats.priceChangePercent),
      high24h: toNum(stats.highPrice),
      low24h: toNum(stats.lowPrice),
      bid: toNum(bt?.bidPrice),
      ask: toNum(bt?.askPrice),
      volume24hBase: toNum(stats.volume),
      markPrice: toNum(m?.markPrice),
      indexPrice: toNum(m?.indexPrice),
      fundingRate: toNum(m?.lastFundingRate),
      fundingIntervalHours: 8,
      nextFundingTime: toNum(m?.nextFundingTime),
      time: toNum(stats.closeTime) ?? Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("binance", base);
    const book = await getBinanceClient().getOrderBook({ symbol: contract, limit: 50 });
    return { exchange: "binance", symbol: base, contract, ...normaliseBook(book.bids, book.asks, depth), time: toNum(book.T) ?? Date.now() };
  },
  async getFunding(bases) {
    const marks = await cached("binance:marks", () => getBinanceClient().getMarkPrice());
    const out: FundingRate[] = [];
    for (const base of bases) {
      const contract = contractFor("binance", base);
      const row = marks.find((m) => m.symbol === contract);
      const rate = toNum(row?.lastFundingRate);
      if (!row || rate === undefined) continue;
      out.push(funding("binance", base, contract, rate, { markPrice: toNum(row.markPrice), indexPrice: toNum(row.indexPrice), nextFundingTime: toNum(row.nextFundingTime) }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const rows = await getBinanceClient().getKlines({ symbol: contractFor("binance", base), interval: "1h", limit: Math.min(hours, 1000) });
    return rows.map((k) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: toNum(k[5]) }));
  },
};

// ------------------------------------------------------------------ Bybit

const bybit: MarketAdapter = {
  id: "bybit",
  async getTicker(base) {
    const contract = contractFor("bybit", base);
    const res = await getBybitClient().getTickers({ category: "linear", symbol: contract });
    const row = res.result.list[0];
    if (!row) throw new Error(`Bybit has no linear perpetual ${contract}`);
    const last = requireNum(row.lastPrice, "Bybit last price");
    const pct = toNum(row.price24hPcnt);
    return {
      exchange: "bybit",
      symbol: base,
      contract,
      last,
      open24h: toNum(row.prevPrice24h),
      change24hPct: pct === undefined ? undefined : pct * 100,
      high24h: toNum(row.highPrice24h),
      low24h: toNum(row.lowPrice24h),
      bid: toNum(row.bid1Price),
      ask: toNum(row.ask1Price),
      markPrice: toNum(row.markPrice),
      indexPrice: toNum(row.indexPrice),
      volume24hBase: toNum(row.volume24h),
      fundingRate: toNum(row.fundingRate),
      fundingIntervalHours: 8,
      nextFundingTime: toNum(row.nextFundingTime),
      time: toNum(res.time) ?? Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("bybit", base);
    const res = await getBybitClient().getOrderbook({ category: "linear", symbol: contract, limit: Math.min(Math.max(depth, 1), 200) });
    return { exchange: "bybit", symbol: base, contract, ...normaliseBook(res.result.b, res.result.a, depth), time: toNum(res.result.ts) ?? Date.now() };
  },
  async getFunding(bases) {
    const res = await cached("bybit:linear", () => getBybitClient().getTickers({ category: "linear" }));
    const out: FundingRate[] = [];
    for (const base of bases) {
      const contract = contractFor("bybit", base);
      const row = res.result.list.find((t) => t.symbol === contract);
      const rate = toNum(row?.fundingRate);
      if (!row || rate === undefined) continue;
      out.push(funding("bybit", base, contract, rate, { markPrice: toNum(row.markPrice), indexPrice: toNum(row.indexPrice), nextFundingTime: toNum(row.nextFundingTime) }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const res = await getBybitClient().getKline({ category: "linear", symbol: contractFor("bybit", base), interval: "60", limit: Math.min(hours, 1000) });
    return res.result.list
      .map((k) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: toNum(k[5]) }))
      .sort((a, b) => a.time - b.time);
  },
};

// -------------------------------------------------------------------- OKX

const okx: MarketAdapter = {
  id: "okx",
  async getTicker(base) {
    const contract = contractFor("okx", base);
    const client = getOkxClient();
    const [rows, fundingRows] = await Promise.all([
      client.getTicker({ instId: contract }),
      client.getFundingRate({ instId: contract }).catch(() => []),
    ]);
    const row = rows[0];
    if (!row) throw new Error(`OKX has no perpetual ${contract}`);
    const last = requireNum(row.last, "OKX last price");
    const open = toNum(row.open24h);
    const f = fundingRows[0];
    return {
      exchange: "okx",
      symbol: base,
      contract,
      last,
      open24h: open,
      change24hPct: pctFromOpen(last, open),
      high24h: toNum(row.high24h),
      low24h: toNum(row.low24h),
      bid: toNum(row.bidPx),
      ask: toNum(row.askPx),
      volume24hBase: toNum(row.volCcy24h),
      fundingRate: toNum(f?.fundingRate),
      fundingIntervalHours: 8,
      nextFundingTime: toNum(f?.fundingTime),
      time: toNum(row.ts) ?? Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("okx", base);
    const rows = await getOkxClient().getOrderBook({ instId: contract, sz: String(Math.min(Math.max(depth, 1), 400)) });
    const book = rows[0];
    return { exchange: "okx", symbol: base, contract, ...normaliseBook(book?.bids, book?.asks, depth), time: toNum(book?.ts) ?? Date.now() };
  },
  async getFunding(bases) {
    const client = getOkxClient();
    const results = await Promise.allSettled(bases.map(async (base) => {
      const contract = contractFor("okx", base);
      const row = (await client.getFundingRate({ instId: contract }))[0];
      const rate = toNum(row?.fundingRate);
      return row && rate !== undefined ? funding("okx", base, contract, rate, { nextFundingTime: toNum(row.fundingTime) }) : null;
    }));
    return results.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
  },
  async getHourlyCandles(base, hours) {
    const rows = await getOkxClient().getCandles({ instId: contractFor("okx", base), bar: "1H", limit: String(Math.min(hours, 300)) });
    return rows
      .map((k) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: toNum(k[6] ?? k[5]) }))
      .sort((a, b) => a.time - b.time);
  },
};

// ----------------------------------------------------------------- Bitget

const bitget: MarketAdapter = {
  id: "bitget",
  async getTicker(base) {
    const contract = contractFor("bitget", base);
    const res = await getBitgetClient().getFuturesTicker({ symbol: contract, productType: "USDT-FUTURES" });
    const row = res.data[0];
    if (!row) throw new Error(`Bitget has no USDT perpetual ${contract}`);
    const last = requireNum(row.lastPr, "Bitget last price");
    const change = toNum(row.change24h);
    return {
      exchange: "bitget",
      symbol: base,
      contract,
      last,
      open24h: toNum(row.open24h),
      change24hPct: change === undefined ? pctFromOpen(last, toNum(row.open24h)) : change * 100,
      high24h: toNum(row.high24h),
      low24h: toNum(row.low24h),
      bid: toNum(row.bidPr),
      ask: toNum(row.askPr),
      markPrice: toNum(row.markPrice),
      indexPrice: toNum(row.indexPrice),
      volume24hBase: toNum(row.baseVolume),
      fundingRate: toNum(row.fundingRate),
      fundingIntervalHours: 8,
      time: toNum(row.ts) ?? Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("bitget", base);
    const res = await getBitgetClient().getFuturesMergeDepth({ symbol: contract, productType: "USDT-FUTURES", limit: "50" });
    return { exchange: "bitget", symbol: base, contract, ...normaliseBook(res.data.bids, res.data.asks, depth), time: toNum(res.data.ts) ?? Date.now() };
  },
  async getFunding(bases) {
    const res = await cached("bitget:tickers", () => getBitgetClient().getFuturesAllTickers({ productType: "USDT-FUTURES" }));
    const out: FundingRate[] = [];
    for (const base of bases) {
      const contract = contractFor("bitget", base);
      const row = res.data.find((t) => t.symbol === contract);
      const rate = toNum(row?.fundingRate);
      if (!row || rate === undefined) continue;
      out.push(funding("bitget", base, contract, rate, { markPrice: toNum(row.markPrice), indexPrice: toNum(row.indexPrice) }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const res = await getBitgetClient().getFuturesCandles({ symbol: contractFor("bitget", base), productType: "USDT-FUTURES", granularity: "1H", limit: String(Math.min(hours, 1000)) });
    return res.data
      .map((k) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: toNum(k[5]) }))
      .sort((a, b) => a.time - b.time);
  },
};

// ---------------------------------------------------------------- Gate.io

const gateio: MarketAdapter = {
  id: "gateio",
  async getTicker(base) {
    const contract = contractFor("gateio", base);
    const rows = await getGateClient().getFuturesTickers({ settle: "usdt", contract });
    const row = rows[0];
    if (!row) throw new Error(`Gate.io has no USDT perpetual ${contract}`);
    const last = requireNum(row.last, "Gate.io last price");
    return {
      exchange: "gateio",
      symbol: base,
      contract,
      last,
      change24hPct: toNum(row.change_percentage),
      high24h: toNum(row.high_24h),
      low24h: toNum(row.low_24h),
      bid: toNum(row.highest_bid),
      ask: toNum(row.lowest_ask),
      markPrice: toNum(row.mark_price),
      indexPrice: toNum(row.index_price),
      volume24hBase: toNum(row.volume_24h_base),
      fundingRate: toNum(row.funding_rate),
      fundingIntervalHours: 8,
      time: Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("gateio", base);
    const book = await getGateClient().getFuturesOrderBook({ settle: "usdt", contract, limit: Math.min(Math.max(depth, 1), 100) });
    return { exchange: "gateio", symbol: base, contract, ...normaliseBook(book.bids, book.asks, depth), time: Math.round((toNum(book.current) ?? Date.now() / 1000) * 1000) };
  },
  async getFunding(bases) {
    const rows = await cached("gateio:tickers", () => getGateClient().getFuturesTickers({ settle: "usdt" }));
    const out: FundingRate[] = [];
    for (const base of bases) {
      const contract = contractFor("gateio", base);
      const row = rows.find((t) => t.contract === contract);
      const rate = toNum(row?.funding_rate);
      if (!row || rate === undefined) continue;
      out.push(funding("gateio", base, contract, rate, { markPrice: toNum(row.mark_price), indexPrice: toNum(row.index_price) }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const rows = await getGateClient().getFuturesCandles({ settle: "usdt", contract: contractFor("gateio", base), interval: "1h", limit: Math.min(hours, 1000) });
    return rows
      .map((k) => ({ time: Number(k.t) * 1000, open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: toNum(k.v) }))
      .sort((a, b) => a.time - b.time);
  },
};

// ----------------------------------------------------------------- KuCoin

interface KucoinContractStats {
  symbol: string;
  lastTradePrice?: unknown;
  priceChgPct?: unknown;
  highPrice?: unknown;
  lowPrice?: unknown;
  markPrice?: unknown;
  indexPrice?: unknown;
  volumeOf24h?: unknown;
  fundingFeeRate?: unknown;
  fundingRateGranularity?: unknown;
}

async function kucoinContracts(): Promise<KucoinContractStats[]> {
  const res = await cached("kucoin:symbols", () => getKucoinClient().getSymbols());
  return res.data as unknown as KucoinContractStats[];
}

const kucoin: MarketAdapter = {
  id: "kucoin",
  async getTicker(base) {
    const contract = contractFor("kucoin", base);
    const client = getKucoinClient();
    const [ticker, contracts] = await Promise.all([client.getTicker({ symbol: contract }), kucoinContracts().catch(() => [])]);
    const row = ticker.data;
    const stats = contracts.find((c) => c.symbol === contract);
    const last = requireNum(row?.price ?? stats?.lastTradePrice, "KuCoin last price");
    const pct = toNum(stats?.priceChgPct);
    const granularity = toNum(stats?.fundingRateGranularity);
    return {
      exchange: "kucoin",
      symbol: base,
      contract,
      last,
      change24hPct: pct === undefined ? undefined : pct * 100,
      high24h: toNum(stats?.highPrice),
      low24h: toNum(stats?.lowPrice),
      bid: toNum(row?.bestBidPrice),
      ask: toNum(row?.bestAskPrice),
      markPrice: toNum(stats?.markPrice),
      indexPrice: toNum(stats?.indexPrice),
      volume24hBase: toNum(stats?.volumeOf24h),
      fundingRate: toNum(stats?.fundingFeeRate),
      fundingIntervalHours: granularity ? granularity / 3_600_000 : 8,
      time: Math.round((toNum(row?.ts) ?? Date.now() * 1e6) / 1e6),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("kucoin", base);
    const res = await getKucoinClient().getPartOrderBookLevel2Depth20({ symbol: contract });
    return { exchange: "kucoin", symbol: base, contract, ...normaliseBook(res.data.bids, res.data.asks, depth), time: Date.now() };
  },
  async getFunding(bases) {
    const contracts = await kucoinContracts();
    const out: FundingRate[] = [];
    for (const base of bases) {
      const contract = contractFor("kucoin", base);
      const row = contracts.find((c) => c.symbol === contract);
      const rate = toNum(row?.fundingFeeRate);
      if (!row || rate === undefined) continue;
      const granularity = toNum(row.fundingRateGranularity);
      out.push(funding("kucoin", base, contract, rate, {
        intervalHours: granularity ? granularity / 3_600_000 : 8,
        markPrice: toNum(row.markPrice),
        indexPrice: toNum(row.indexPrice),
      }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const to = Date.now();
    const from = to - Math.min(hours, 200) * 3_600_000;
    const res = await getKucoinClient().getKlines({ symbol: contractFor("kucoin", base), granularity: 60, from, to });
    return res.data
      .map((k) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: toNum(k[5]) }))
      .sort((a, b) => a.time - b.time);
  },
};

// --------------------------------------------------------------- Coinbase

interface CoinbaseFutureProduct {
  product_id: string;
  display_name?: string;
  price?: unknown;
  price_percentage_change_24h?: unknown;
  high_24h?: unknown;
  low_24h?: unknown;
  volume_24h?: unknown;
  future_product_details?: {
    contract_root_unit?: string;
    funding_rate?: unknown;
    index_price?: unknown;
    funding_interval?: string;
  } | null;
}

async function coinbaseFutures(): Promise<CoinbaseFutureProduct[]> {
  const res = await cached("coinbase:futures", () => getCoinbaseClient().getPublicProducts({ product_type: "FUTURE", limit: 1000 }));
  return res.products as unknown as CoinbaseFutureProduct[];
}

/** Coinbase lists US perpetual-style futures as e.g. `BIP-20DEC30-CDE` with display name "BTC Perp". */
async function coinbasePerp(base: string): Promise<CoinbaseFutureProduct> {
  const products = await coinbaseFutures();
  const wanted = base.toUpperCase();
  const match = products.find((p) => /perp/i.test(p.display_name ?? "") && (p.future_product_details?.contract_root_unit ?? "").toUpperCase() === wanted)
    ?? products.find((p) => (p.display_name ?? "").toUpperCase() === `${wanted} PERP`);
  if (!match) throw new Error(`Coinbase has no perpetual future for ${wanted}`);
  return match;
}

function intervalFromString(value: string | undefined, fallback: number): number {
  const seconds = value ? toNum(value.replace(/s$/, "")) : undefined;
  return seconds ? seconds / 3600 : fallback;
}

const coinbase: MarketAdapter = {
  id: "coinbase",
  async getTicker(base) {
    const product = await coinbasePerp(base);
    const last = requireNum(product.price, "Coinbase price");
    const details = product.future_product_details ?? {};
    return {
      exchange: "coinbase",
      symbol: base,
      contract: product.product_id,
      last,
      change24hPct: toNum(product.price_percentage_change_24h),
      high24h: toNum(product.high_24h),
      low24h: toNum(product.low_24h),
      indexPrice: toNum(details.index_price),
      fundingRate: toNum(details.funding_rate),
      fundingIntervalHours: intervalFromString(details.funding_interval, 1),
      time: Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const product = await coinbasePerp(base);
    const res = await getCoinbaseClient().getPublicProductBook({ product_id: product.product_id, limit: Math.min(Math.max(depth, 1), 100) });
    const book = res.pricebook;
    const time = book.time ? Date.parse(book.time) : Date.now();
    return { exchange: "coinbase", symbol: base, contract: product.product_id, ...normaliseBook(book.bids, book.asks, depth), time: Number.isFinite(time) ? time : Date.now() };
  },
  async getFunding(bases) {
    const out: FundingRate[] = [];
    for (const base of bases) {
      const product = await coinbasePerp(base).catch(() => null);
      const details = product?.future_product_details;
      const rate = toNum(details?.funding_rate);
      if (!product || rate === undefined) continue;
      out.push(funding("coinbase", base, product.product_id, rate, {
        intervalHours: intervalFromString(details?.funding_interval, 1),
        markPrice: toNum(product.price),
        indexPrice: toNum(details?.index_price),
      }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const product = await coinbasePerp(base);
    const end = Math.floor(Date.now() / 1000);
    const start = end - Math.min(hours, 300) * 3600;
    const res = await getCoinbaseClient().getPublicProductCandles({ product_id: product.product_id, start: String(start), end: String(end), granularity: "ONE_HOUR" });
    return res.candles
      .map((k) => ({ time: Number(k.start) * 1000, open: Number(k.open), high: Number(k.high), low: Number(k.low), close: Number(k.close), volume: toNum(k.volume) }))
      .sort((a, b) => a.time - b.time);
  },
};

// ----------------------------------------------------------------- Kraken

const kraken: MarketAdapter = {
  id: "kraken",
  async getTicker(base) {
    const contract = contractFor("kraken", base);
    const res = await getKrakenClient().getTicker({ symbol: contract });
    const row = res.ticker;
    if (!row) throw new Error(`Kraken Futures has no perpetual ${contract}`);
    const last = requireNum(row.last ?? row.markPrice, "Kraken last price");
    const open = toNum(row.open24h);
    return {
      exchange: "kraken",
      symbol: base,
      contract,
      last,
      open24h: open,
      change24hPct: pctFromOpen(last, open),
      high24h: toNum(row.high24h),
      low24h: toNum(row.low24h),
      bid: toNum(row.bid),
      ask: toNum(row.ask),
      markPrice: toNum(row.markPrice),
      indexPrice: toNum(row.indexPrice),
      volume24hBase: toNum(row.vol24h),
      fundingRate: toNum(rec(row).relativeFundingRate),
      fundingIntervalHours: 1,
      time: row.lastTime ? Date.parse(row.lastTime) || Date.now() : Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("kraken", base);
    const res = await getKrakenClient().getOrderbook({ symbol: contract });
    return { exchange: "kraken", symbol: base, contract, ...normaliseBook(res.orderBook.bids, res.orderBook.asks, depth), time: Date.now() };
  },
  async getFunding(bases) {
    const res = await cached("kraken:tickers", () => getKrakenClient().getTickers());
    const out: FundingRate[] = [];
    for (const base of bases) {
      const contract = contractFor("kraken", base);
      const row = res.tickers.find((t) => t.symbol.toUpperCase() === contract);
      // Kraken reports relativeFundingRate as the hourly relative rate; fall back to fundingRate / markPrice.
      const mark = toNum(row?.markPrice);
      const relative = toNum(rec(row).relativeFundingRate) ?? (mark && mark > 0 && toNum(row?.fundingRate) !== undefined ? Number(row?.fundingRate) / mark : undefined);
      if (!row || relative === undefined) continue;
      out.push(funding("kraken", base, contract, relative, { markPrice: mark, indexPrice: toNum(row.indexPrice) }));
    }
    return out;
  },
  async getHourlyCandles() {
    return [];
  },
};

// -------------------------------------------------------------------- HTX

const htx: MarketAdapter = {
  id: "htx",
  async getTicker(base) {
    const contract = contractFor("htx", base);
    const client = getHtxClient();
    const [res, rates] = await Promise.all([
      client.getLinearSwapTicker({ contract_code: contract }),
      cached("htx:funding", () => client.getLinearSwapFundingRates()).catch(() => null),
    ]);
    const tick = res.tick;
    const last = requireNum(tick?.close, "HTX last price");
    const open = toNum(tick?.open);
    const f = rates?.data.find((r) => r.contract_code === contract);
    return {
      exchange: "htx",
      symbol: base,
      contract,
      last,
      open24h: open,
      change24hPct: pctFromOpen(last, open),
      high24h: toNum(tick?.high),
      low24h: toNum(tick?.low),
      bid: toNum(tick?.bid?.[0]),
      ask: toNum(tick?.ask?.[0]),
      fundingRate: toNum(f?.funding_rate),
      fundingIntervalHours: 8,
      nextFundingTime: toNum(f?.funding_time),
      time: toNum(tick?.ts) ?? Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const contract = contractFor("htx", base);
    const res = await getHtxClient().getLinearSwapMarketDepth({ contract_code: contract, type: "step0" });
    return { exchange: "htx", symbol: base, contract, ...normaliseBook(res.tick?.bids, res.tick?.asks, depth), time: toNum(res.tick?.ts) ?? Date.now() };
  },
  async getFunding(bases) {
    const res = await cached("htx:funding", () => getHtxClient().getLinearSwapFundingRates());
    const out: FundingRate[] = [];
    for (const base of bases) {
      const contract = contractFor("htx", base);
      const row = res.data.find((r) => r.contract_code === contract);
      const rate = toNum(row?.funding_rate);
      if (!row || rate === undefined) continue;
      out.push(funding("htx", base, contract, rate, { nextFundingTime: toNum(row.funding_time) }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const res = await getHtxClient().getLinearSwapKlines({ contract_code: contractFor("htx", base), period: "60min", size: Math.min(hours, 1000) });
    return res.data
      .map((k) => ({ time: Number(k.id) * 1000, open: Number(k.open), high: Number(k.high), low: Number(k.low), close: Number(k.close), volume: toNum(k.amount) }))
      .sort((a, b) => a.time - b.time);
  },
};

// ------------------------------------------------------------ Hyperliquid

async function hyperliquidContexts() {
  return cached("hyperliquid:ctx", () => getHyperliquidClient().getPerpAssetContexts());
}

const hyperliquid: MarketAdapter = {
  id: "hyperliquid",
  async getTicker(base) {
    const [meta, ctxs] = await hyperliquidContexts();
    const index = meta.universe.findIndex((a) => a.name.toUpperCase() === base.toUpperCase());
    const ctx = index >= 0 ? ctxs[index] : undefined;
    if (!ctx) throw new Error(`Hyperliquid has no perpetual ${base}`);
    const last = requireNum(ctx.midPx ?? ctx.markPx, "Hyperliquid mid price");
    const prev = toNum(ctx.prevDayPx);
    return {
      exchange: "hyperliquid",
      symbol: base,
      contract: base,
      last,
      open24h: prev,
      change24hPct: pctFromOpen(last, prev),
      markPrice: toNum(ctx.markPx),
      indexPrice: toNum(ctx.oraclePx),
      volume24hBase: toNum(ctx.dayBaseVlm),
      fundingRate: toNum(ctx.funding),
      fundingIntervalHours: 1,
      time: Date.now(),
    };
  },
  async getOrderBook(base, depth) {
    const book = await getHyperliquidClient().getOrderBook({ coin: base });
    if (!book) throw new Error(`Hyperliquid has no order book for ${base}`);
    const [bids, asks] = book.levels;
    return { exchange: "hyperliquid", symbol: base, contract: base, ...normaliseBook(bids, asks, depth), time: toNum(book.time) ?? Date.now() };
  },
  async getFunding(bases) {
    const [meta, ctxs] = await hyperliquidContexts();
    const out: FundingRate[] = [];
    for (const base of bases) {
      const index = meta.universe.findIndex((a) => a.name.toUpperCase() === base.toUpperCase());
      const ctx = index >= 0 ? ctxs[index] : undefined;
      const rate = toNum(ctx?.funding);
      if (!ctx || rate === undefined) continue;
      out.push(funding("hyperliquid", base, base, rate, { markPrice: toNum(ctx.markPx), indexPrice: toNum(ctx.oraclePx) }));
    }
    return out;
  },
  async getHourlyCandles(base, hours) {
    const endTime = Date.now();
    const rows = await getHyperliquidClient().getCandles({ coin: base, interval: "1h", startTime: endTime - Math.min(hours, 1000) * 3_600_000, endTime });
    return rows
      .map((k) => ({ time: Number(k.t), open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: toNum(k.v) }))
      .sort((a, b) => a.time - b.time);
  },
};

export const ADAPTERS: Record<ExchangeId, MarketAdapter> = {
  binance,
  bybit,
  okx,
  bitget,
  gateio,
  kucoin,
  coinbase,
  kraken,
  htx,
  hyperliquid,
};
