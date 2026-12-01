// Discord sign-in, step 2: Discord sends the proofer back here with a code.
// GET /api/auth/discord/callback?code=...&state=...
//
// Checks the state nonce against the cookie set by /start, exchanges
// the code for tokens, reads the proofer's own Discord profile, and
// stores the tokens server-side bound to the wallet from the state.
// Then back to Settings. Every failure lands on Settings with a short
// reason in the URL, never a raw error page, and tokens are never
// logged or returned to the client.

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { exchangeCode, getMe, getDiscordConfig, upsertDiscordAccount, DiscordApiError } from "@/lib/discord";

function settingsRedirect(req: Request, reason: string): NextResponse {
  const url = new URL("/settings", req.url);
  url.searchParams.set("discord", reason);
  return NextResponse.redirect(url);
}

function decodeState(raw: string): { n?: string; w?: string } | null {
  try {
    const padded = raw.replace(/-/g, "+").replace(/_/g, "/");
    const json = Buffer.from(padded, "base64").toString("utf8");
    const v = JSON.parse(json) as { n?: string; w?: string };
    if (typeof v.n !== "string" || typeof v.w !== "string") return null;
    return v;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code") ?? "";
  const stateRaw = url.searchParams.get("state") ?? "";
  const denied = url.searchParams.get("error");
  if (denied) return settingsRedirect(req, "denied");
  if (!code || !stateRaw) return settingsRedirect(req, "bad_callback");

  const store = await cookies();
  const nonceCookie = store.get("discord_oauth_state")?.value ?? "";
  const state = decodeState(stateRaw);
  if (!state || !nonceCookie || state.n !== nonceCookie) {
    return settingsRedirect(req, "bad_state");
  }
  if (typeof state.w !== "string" || !/^g1[a-z0-9]{38}$/.test(state.w)) {
    return settingsRedirect(req, "bad_wallet");
  }
  const wallet = state.w;

  const cfg = getDiscordConfig();
  if (!cfg) return settingsRedirect(req, "setup_needed");
  const db = getDb();
  if (!db) return settingsRedirect(req, "no_db");

  try {
    const tokens = await exchangeCode(cfg, code);
    const me = await getMe(tokens.access_token);
    await upsertDiscordAccount(db, wallet, me, tokens);
  } catch (e) {
    // The same Discord account is already bound to another wallet:
    // say so plainly instead of a generic failure. One Discord
    // identity belongs to one Proofly wallet, so it cannot be
    // double bound.
    if ((e as { code?: string })?.code === "P2002") {
      return settingsRedirect(req, "already_linked");
    }
    if (e instanceof DiscordApiError && (e.status === 400 || e.status === 401)) {
      return settingsRedirect(req, "discord_refused");
    }
    return settingsRedirect(req, "discord_unreachable");
  }

  const res = settingsRedirect(req, "connected");
  res.cookies.set("discord_oauth_state", "", { httpOnly: true, path: "/api/auth/discord", maxAge: 0 });
  return res;
}
