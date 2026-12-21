import type { BookLevel } from "./types.js";

export function toNum(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function requireNum(value: unknown, what: string): number {
  const n = toNum(value);
  if (n === undefined) throw new Error(`Missing or invalid ${what}`);
  return n;
}

export function annualisePct(rate: number, intervalHours: number): number {
  return rate * (24 / intervalHours) * 365 * 100;
}

type RawLevel = readonly unknown[] | object;

function toLevel(raw: unknown): BookLevel | null {
  if (raw === null || typeof raw !== 'object') return null;
  let price: number | undefined;
  let size: number | undefined;
  if (Array.isArray(raw)) {
    price = toNum(raw[0]);
    size = toNum(raw[1]);
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    price = toNum(obj.p ?? obj.px ?? obj.price);
    size = toNum(obj.s ?? obj.sz ?? obj.size);
  }
  if (price === undefined || size === undefined) return null;
  return [price, Math.abs(size)];
}

/** Normalises any venue's level format and sorts bids high to low, asks low to high. */
export function normaliseBook(bids: readonly unknown[] | undefined, asks: readonly unknown[] | undefined, depth: number): { bids: BookLevel[]; asks: BookLevel[] } {
  const b = (bids ?? []).map(toLevel).filter((l): l is BookLevel => l !== null).sort((x, y) => y[0] - x[0]);
  const a = (asks ?? []).map(toLevel).filter((l): l is BookLevel => l !== null).sort((x, y) => x[0] - y[0]);
  return { bids: b.slice(0, depth), asks: a.slice(0, depth) };
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/** Short-lived in-memory cache so panes and reports that refresh together share one request. */
export class TtlCache<T> {
  private readonly entries = new Map<string, { at: number; value: Promise<T> }>();

  constructor(private readonly ttlMs: number, private readonly now: () => number = Date.now) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    const at = this.now();
    if (hit && at - hit.at < this.ttlMs) return hit.value;
    const value = load();
    this.entries.set(key, { at, value });
    value.catch(() => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    });
    return value;
  }

  clear(): void {
    this.entries.clear();
  }
}
