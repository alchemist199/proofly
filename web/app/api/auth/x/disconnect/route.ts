// Disconnect X: revoke the token at X (best effort) and delete the
// stored row. POST /api/auth/x/disconnect { walletAddress } -> 200.
// The wallet address alone identifies the row, same as the other
// wallet-address routes in this app.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readWallet } from "@/lib/hunter";
import { deleteXAccount, getXAccount, getXConfig, revokeToken } from "@/lib/x";

export async function POST(req: Request) {
  const db = getDb();
  if (!db) {
    return NextResponse.json({ error: "Not available on this preview." }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const wallet = readWallet((body as Record<string, unknown> | null)?.walletAddress);
  if (!wallet) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  const cfg = getXConfig();
  const account = await getXAccount(db, wallet);
  if (account && cfg) {
    await revokeToken(cfg, account.accessToken);
  }
  await deleteXAccount(db, wallet);
  return NextResponse.json({ disconnected: true });
}
