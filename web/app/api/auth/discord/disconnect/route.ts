// Disconnect Discord: revoke the token at Discord (best effort) and
// delete the stored row. POST /api/auth/discord/disconnect
// { walletAddress } -> 200. The wallet address alone identifies the
// row, same as the other wallet-address routes in this app.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readWallet } from "@/lib/hunter";
import { deleteDiscordAccount, getDiscordAccount, getDiscordConfig, revokeToken } from "@/lib/discord";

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
  const cfg = getDiscordConfig();
  const account = await getDiscordAccount(db, wallet);
  if (account && cfg) {
    await revokeToken(cfg, account.accessToken);
  }
  await deleteDiscordAccount(db, wallet);
  return NextResponse.json({ disconnected: true });
}
