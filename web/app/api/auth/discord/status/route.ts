// Discord connection status for one wallet. Never returns tokens.
// GET /api/auth/discord/status?wallet=g1... -> { connected, username? }

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readWallet } from "@/lib/hunter";
import { getDiscordAccount } from "@/lib/discord";

export async function GET(req: Request) {
  const wallet = readWallet(new URL(req.url).searchParams.get("wallet") ?? "");
  if (!wallet) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  const db = getDb();
  if (!db) return NextResponse.json({ connected: false, noDb: true });
  const account = await getDiscordAccount(db, wallet);
  if (!account) return NextResponse.json({ connected: false });
  return NextResponse.json({ connected: true, username: account.username });
}
