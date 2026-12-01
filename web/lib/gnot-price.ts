// GNOT reference price, server only (2026-12-01, user order).
// Source: KuCoin GNOT-USDT, public level1 API, no key needed:
// https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=GNOT-USDT
// The price is used for ONE thing: the $3 early unstake fee, converted
// to GNOT at the current price.
//
// Honest limits:
// - Testnet GNOT itself has no market price. The KuCoin price is the
//   mainnet GNOT reference price, used only to size the fee in GNOT.
//   The UI must say the dollar figure is a reference price.
// - If KuCoin cannot be reached, the last good price held in memory is
//   returned with its fetchedAt time, so the UI can label it as stale.
//   If no price was ever fetched, this returns null and callers must
//   say so plainly instead of inventing a number. Never hardcode a
//   price and never silently use a stale one without its timestamp.

const KUCOIN_LEVEL1_URL =
  "https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=GNOT-USDT";
const PRICE_SOURCE = "KuCoin GNOT-USDT";
const FETCH_TIMEOUT_MS = 5000;
const FRESH_TTL_MS = 60_000;

export interface GnotPrice {
  usdPerGnot: number;
  fetchedAt: string;
  source: string;
  stale: boolean;
}

let cached: { usdPerGnot: number; fetchedAt: number } | null = null;

export async function getGnotUsdPrice(): Promise<GnotPrice | null> {
  const now = Date.now();
  if (cached && now - cached.fetchedAt < FRESH_TTL_MS) {
    return {
      usdPerGnot: cached.usdPerGnot,
      fetchedAt: new Date(cached.fetchedAt).toISOString(),
      source: PRICE_SOURCE,
      stale: false,
    };
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(KUCOIN_LEVEL1_URL, { signal: ctrl.signal, cache: "no-store" });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`KuCoin HTTP ${res.status}`);
    const json: unknown = await res.json();
    const price = Number(
      (json as { data?: { price?: unknown } } | null)?.data?.price
    );
    if (!Number.isFinite(price) || price <= 0) throw new Error("KuCoin price not a number");
    cached = { usdPerGnot: price, fetchedAt: now };
    return { usdPerGnot: price, fetchedAt: new Date(now).toISOString(), source: PRICE_SOURCE, stale: false };
  } catch {
    if (cached) {
      return {
        usdPerGnot: cached.usdPerGnot,
        fetchedAt: new Date(cached.fetchedAt).toISOString(),
        source: PRICE_SOURCE,
        stale: true,
      };
    }
    return null;
  }
}
