// X sign-in, step 2: X sends the proofer back here with a code.
// GET /api/auth/x/callback?code=...&state=...
//
// Checks the state nonce against the cookie set by /start, exchanges
// the code (PKCE) for tokens, reads the proofer's own X profile, and
// stores the tokens server-side bound to the wallet from the state.
// Then back to Settings. Every failure lands on Settings with a short
// reason in the URL, never a raw error page, and tokens are never
// logged or returned to the client.

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { exchangeCode, getMe, getXConfig, upsertXAccount, XApiError } from "@/lib/x";

function settingsRedirect(req: Request, reason: string): NextResponse {
  const url = new URL("/settings", req.url);
  url.searchParams.set("x", reason);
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
  const nonceCookie = store.get("x_oauth_state")?.value ?? "";
  const verifier = store.get("x_oauth_verifier")?.value ?? "";
  const state = decodeState(stateRaw);
  if (!state || !nonceCookie || state.n !== nonceCookie || !verifier) {
    return settingsRedirect(req, "bad_state");
  }
  if (typeof state.w !== "string" || !/^g1[a-z0-9]{38}$/.test(state.w)) {
    return settingsRedirect(req, "bad_wallet");
  }
  const wallet = state.w;

  const cfg = getXConfig();
  if (!cfg) return settingsRedirect(req, "setup_needed");
  const db = getDb();
  if (!db) return settingsRedirect(req, "no_db");

  try {
    const tokens = await exchangeCode(cfg, code, verifier);
    const me = await getMe(tokens.access_token);
    await upsertXAccount(db, wallet, me, tokens);
  } catch (e) {
    // The same X account is already bound to another wallet: say so
    // plainly instead of a generic failure. One X identity belongs
    // to one Proofly wallet, so it cannot be double bound.
    if ((e as { code?: string })?.code === "P2002") {
      return settingsRedirect(req, "already_linked");
    }
    if (e instanceof XApiError && (e.status === 400 || e.status === 401)) {
      return settingsRedirect(req, "x_refused");
    }
    return settingsRedirect(req, "x_unreachable");
  }

  const res = settingsRedirect(req, "connected");
  for (const name of ["x_oauth_state", "x_oauth_verifier"]) {
    res.cookies.set(name, "", { httpOnly: true, path: "/api/auth/x", maxAge: 0 });
  }
  return res;
}
