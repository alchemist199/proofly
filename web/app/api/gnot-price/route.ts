// GET /api/gnot-price — live GNOT reference price (KuCoin GNOT-USDT).
// Server-only fetch: the browser never talks to KuCoin directly.
// Returns { price: GnotPrice | null }. Null means KuCoin could not be
// reached and no price was ever cached; callers must say so plainly
// instead of inventing a number.

import { NextResponse } from "next/server";
import { getGnotUsdPrice } from "@/lib/gnot-price";

export async function GET() {
  const price = await getGnotUsdPrice();
  return NextResponse.json({ price });
}
