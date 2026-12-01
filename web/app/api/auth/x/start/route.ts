// X sign-in, step 1: send the proofer to X to authorize Proofly.
// GET /api/auth/x/start?wallet=g1...
//
// The wallet rides inside the OAuth `state` value (base64url JSON
// {n: nonce, w: wallet}); the nonce is also kept in an httpOnly
// cookie, and the callback only accepts a state whose nonce matches
// the cookie. The PKCE code verifier lives in a second httpOnly
// cookie. Neither cookie ever reaches the client script.
//
// Without X_CLIENT_ID / X_CLIENT_SECRET configured the route sends
// the proofer back to Settings with a plain message instead of
// failing with raw JSON: the X app keys do not exist yet.

import { NextResponse } from "next/server";
import { buildAuthorizeUrl, codeChallenge, getXConfig, newCodeVerifier } from "@/lib/x";
import { readWallet } from "@/lib/hunter";

function base64urlJson(v: unknown): string {
  return Buffer.from(JSON.stringify(v))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function settingsRedirect(req: Request, reason: string): NextResponse {
  const url = new URL("/settings", req.url);
  url.searchParams.set("x", reason);
  return NextResponse.redirect(url);
}

export async function GET(req: Request) {
  const wallet = readWallet(new URL(req.url).searchParams.get("wallet") ?? "");
  if (!wallet) return settingsRedirect(req, "bad_wallet");
  const cfg = getXConfig();
  if (!cfg) return settingsRedirect(req, "setup_needed");

  const nonce = base64urlJson({ n: Date.now(), r: Math.random().toString(36).slice(2) })
    .replace(/=/g, "")
    .slice(0, 32);
  const verifier = newCodeVerifier();
  const state = base64urlJson({ n: nonce, w: wallet });
  const authorizeUrl = buildAuthorizeUrl(cfg, state, codeChallenge(verifier));

  const res = NextResponse.redirect(authorizeUrl);
  const cookieOpts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api/auth/x",
    maxAge: 600,
  };
  res.cookies.set("x_oauth_state", nonce, cookieOpts);
  res.cookies.set("x_oauth_verifier", verifier, cookieOpts);
  return res;
}
