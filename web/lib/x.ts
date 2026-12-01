// X (Twitter) API client, server-only.
//
// What the X API costs in December 2026 (checked 2026-12-01 against
// the docs.x.com pricing page via several independent write-ups that
// quote it, because docs.x.com itself blocks this VM's fetcher):
//
// - There is NO free tier for new developers. X moved to pay-per-use
//   on 6 Feb 2026: prepaid credits, no subscription, no monthly
//   allowance. Legacy Basic ($200/mo) and Pro ($5,000/mo) were retired
//   during 2026.
// - User read: $0.010 per user returned. Following/followers read:
//   $0.010 per account returned. Owned reads (the authenticated user
//   reading their own data, and only when they own the developer app):
//   $0.001 per resource. A proofer does not own the Proofly app, so
//   the $0.010 rate applies to their follow checks.
// - One-time signup incentives exist ($20 credit after a first card +
//   first credit purchase, first auto-recharge matched up to $50),
//   but they need a card on file and a first purchase. Nothing here
//   buys credits: with a zero balance the X API answers 403 and the
//   check fails honestly instead of billing anything.
// - Rate limits: GET /2/users/by/username/:username 300/15min per app,
//   900/15min per user; GET /2/users/:id/following 300/15min per app,
//   300/15min per user.
//
// There is also NO single-check endpoint in X API v2. The only
// documented way to test a follow is to page through
// GET /2/users/:id/following (max_results up to 1000) and look for the
// target. The list comes back most recent first, so a fresh follow
// sits near the top. A negative answer costs the whole list: a proofer
// who follows 2,000 accounts costs $20.00 a check. That is why the
// scan below is CAPPED (default 5 pages of 100 = at most 500 accounts,
// at most $5.00 a check, usually far less). If the target is not in
// those pages the answer is "not seen", not a proven "not following",
// and the rejection reason says exactly that.
//
// Cost controls in one place: handle -> ID lookups are cached in the
// database (XHandleCache), follow checks run only on a Verify click,
// never on a timer, and the scan stops the moment the target is found.

import { createHash, randomBytes } from "crypto";
import type { PrismaClient } from "@prisma/client";

// OAuth scopes: read the proofer's own profile, read who they follow,
// and keep a refresh token so they do not have to sign in again.
export const X_SCOPES = "users.read follows.read offline.access";

// How many pages of the following list one Verify click may scan.
// 5 pages x 100 accounts = 500 accounts = at most $5.00 at the
// $0.010 rate, and a fresh follow is normally on page 1.
export const X_FOLLOW_CHECK_MAX_PAGES = Number(
  process.env.X_FOLLOW_CHECK_MAX_PAGES ?? 5
);
const X_FOLLOW_CHECK_PAGE_SIZE = 100;
const X_CALL_TIMEOUT_MS = 15000;

export class XApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class XNotConfiguredError extends Error {
  constructor() {
    super("X sign-in is not set up yet.");
  }
}

export interface XConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function getXConfig(): XConfig | null {
  const clientId = process.env.X_CLIENT_ID?.trim();
  const clientSecret = process.env.X_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri:
      process.env.X_REDIRECT_URI?.trim() ||
      "https://proofly-gno.vercel.app/api/auth/x/callback",
  };
}

// Base URLs are overridable so tests can point at a mock X server.
// Production defaults: API on api.x.com, authorize on x.com.
function xApiBase(): string {
  return (process.env.X_API_BASE_URL?.trim() || "https://api.x.com/2").replace(/\/$/, "");
}
function xAuthorizeBase(): string {
  return (process.env.X_AUTHORIZE_URL?.trim() || "https://x.com/i/oauth2/authorize").replace(
    /\/$/,
    ""
  );
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// PKCE: a random verifier, and its SHA-256 challenge for the authorize URL.
export function newCodeVerifier(): string {
  return base64url(randomBytes(32));
}
export function codeChallenge(verifier: string): string {
  return base64url(createHash("sha256").update(verifier).digest());
}

export function buildAuthorizeUrl(
  cfg: XConfig,
  state: string,
  challenge: string
): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: X_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${xAuthorizeBase()}?${q.toString()}`;
}

interface XTokenResponse {
  token_type?: string;
  expires_in?: number;
  access_token: string;
  refresh_token?: string;
  scope?: string;
}

async function tokenRequest(
  cfg: XConfig,
  params: Record<string, string>
): Promise<XTokenResponse> {
  const body = new URLSearchParams(params);
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  let res: Response;
  try {
    res = await fetch(`${xApiBase()}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body,
      signal: AbortSignal.timeout(X_CALL_TIMEOUT_MS),
    });
  } catch {
    throw new XApiError(502, "X did not answer. Try again.");
  }
  if (!res.ok) {
    const detail = await shortErrorDetail(res);
    throw new XApiError(res.status, `X refused the sign-in (${detail}).`);
  }
  const data = (await res.json()) as XTokenResponse;
  if (!data.access_token) throw new XApiError(502, "X answered without a token.");
  return data;
}

export async function exchangeCode(
  cfg: XConfig,
  code: string,
  verifier: string
): Promise<XTokenResponse> {
  return tokenRequest(cfg, {
    grant_type: "authorization_code",
    code,
    redirect_uri: cfg.redirectUri,
    code_verifier: verifier,
  });
}

export async function refreshAccessToken(
  cfg: XConfig,
  refreshToken: string
): Promise<XTokenResponse> {
  return tokenRequest(cfg, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

export async function revokeToken(cfg: XConfig, token: string): Promise<void> {
  const body = new URLSearchParams({ token, token_type_hint: "access_token" });
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  try {
    await fetch(`${xApiBase()}/oauth2/revoke`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body,
      signal: AbortSignal.timeout(X_CALL_TIMEOUT_MS),
    });
  } catch {
    // Revocation is best effort: the stored tokens are deleted anyway.
  }
}

async function shortErrorDetail(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as {
      detail?: string;
      errors?: { message?: string }[];
      error_description?: string;
      error?: string;
    };
    return (
      data.detail ??
      data.errors?.[0]?.message ??
      data.error_description ??
      data.error ??
      `HTTP ${res.status}`
    );
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function xGet(
  path: string,
  accessToken: string
): Promise<{ status: number; data: unknown }> {
  let res: Response;
  try {
    res = await fetch(`${xApiBase()}${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(X_CALL_TIMEOUT_MS),
    });
  } catch {
    throw new XApiError(502, "X did not answer. Try again.");
  }
  if (!res.ok) {
    const detail = await shortErrorDetail(res);
    throw new XApiError(res.status, detail);
  }
  return { status: res.status, data: await res.json() };
}

export interface XMe {
  id: string;
  username: string;
  name?: string;
}

export async function getMe(accessToken: string): Promise<XMe> {
  const { data } = await xGet("/users/me", accessToken);
  const me = (data as { data?: XMe }).data;
  if (!me?.id || !me?.username) throw new XApiError(502, "X answered without a profile.");
  return me;
}

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

export function normalizeHandle(raw: string): string | null {
  const h = raw.trim().replace(/^@/, "").toLowerCase();
  return HANDLE_RE.test(h) ? h : null;
}

// Resolve a handle to an X user ID, cached in the database so the
// $0.010 lookup runs once per target, not once per Verify click.
export async function resolveXUserId(
  db: PrismaClient,
  handle: string,
  accessToken: string
): Promise<string> {
  const normalized = normalizeHandle(handle);
  if (!normalized) throw new XApiError(400, "That X handle does not look right.");
  const cached = await db.xHandleCache.findUnique({ where: { handle: normalized } });
  if (cached) return cached.xUserId;
  const { data } = await xGet(`/users/by/username/${normalized}`, accessToken);
  const user = (data as { data?: { id?: string } }).data;
  if (!user?.id) throw new XApiError(404, `No X account called @${normalized}.`);
  await db.xHandleCache.upsert({
    where: { handle: normalized },
    update: { xUserId: user.id, fetchedAt: new Date() },
    create: { handle: normalized, xUserId: user.id },
  });
  return user.id;
}

export interface FollowCheck {
  following: boolean;
  scanned: number;
  capped: boolean;
}

// Page through the proofer's own following list looking for one target.
// Stops the moment the target is found. capped is true when the scan
// hit the page cap without finding the target: the follow was not
// seen in the first pages, which is not the same as proven unfollowed.
export async function isFollowing(
  userId: string,
  targetId: string,
  accessToken: string
): Promise<FollowCheck> {
  let scanned = 0;
  let token: string | undefined;
  for (let page = 0; page < X_FOLLOW_CHECK_MAX_PAGES; page++) {
    const q = new URLSearchParams({
      max_results: String(X_FOLLOW_CHECK_PAGE_SIZE),
      "user.fields": "id",
    });
    if (token) q.set("pagination_token", token);
    const { data } = await xGet(`/users/${userId}/following?${q.toString()}`, accessToken);
    const body = data as {
      data?: { id: string }[];
      meta?: { result_count?: number; next_token?: string };
    };
    const rows = body.data ?? [];
    scanned += rows.length;
    if (rows.some((u) => u.id === targetId)) {
      return { following: true, scanned, capped: false };
    }
    token = body.meta?.next_token;
    if (!token) return { following: false, scanned, capped: false };
  }
  return { following: false, scanned, capped: true };
}

// --- Stored X accounts ---

export interface StoredXAccount {
  walletAddress: string;
  xUserId: string;
  username: string;
  accessToken: string;
  refreshToken: string | null;
  scope: string | null;
  expiresAt: Date | null;
}

export async function getXAccount(
  db: PrismaClient,
  walletAddress: string
): Promise<StoredXAccount | null> {
  return db.xAccount.findUnique({ where: { walletAddress } });
}

export async function upsertXAccount(
  db: PrismaClient,
  walletAddress: string,
  me: XMe,
  tokens: XTokenResponse
): Promise<void> {
  await db.xAccount.upsert({
    where: { walletAddress },
    update: {
      xUserId: me.id,
      username: me.username,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      scope: tokens.scope ?? X_SCOPES,
      expiresAt: tokens.expires_in
        ? new Date(Date.now() + tokens.expires_in * 1000)
        : null,
    },
    create: {
      walletAddress,
      xUserId: me.id,
      username: me.username,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      scope: tokens.scope ?? X_SCOPES,
      expiresAt: tokens.expires_in
        ? new Date(Date.now() + tokens.expires_in * 1000)
        : null,
    },
  });
}

export async function deleteXAccount(db: PrismaClient, walletAddress: string): Promise<void> {
  await db.xAccount.deleteMany({ where: { walletAddress } });
}

// A usable access token for this wallet, refreshing it first when it is
// expired (or about to expire). Returns null when there is no X account
// or the refresh token is dead: the caller treats that as "not
// connected" and never fakes a check. Throws on a transient X failure
// so the caller can fall back to manual review instead of guessing.
export async function getValidAccessToken(
  db: PrismaClient,
  cfg: XConfig,
  walletAddress: string
): Promise<{ token: string; xUserId: string; username: string } | null> {
  const account = await getXAccount(db, walletAddress);
  if (!account) return null;
  const fresh =
    account.expiresAt && account.expiresAt.getTime() - Date.now() > 60_000;
  if (fresh) {
    return { token: account.accessToken, xUserId: account.xUserId, username: account.username };
  }
  if (!account.refreshToken) {
    // No refresh token and the access token is stale: treat as not
    // connected rather than using a token that may already be dead.
    return null;
  }
  try {
    const tokens = await refreshAccessToken(cfg, account.refreshToken);
    await db.xAccount.update({
      where: { walletAddress },
      data: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? account.refreshToken,
        scope: tokens.scope ?? account.scope,
        expiresAt: tokens.expires_in
          ? new Date(Date.now() + tokens.expires_in * 1000)
          : account.expiresAt,
      },
    });
    return { token: tokens.access_token, xUserId: account.xUserId, username: account.username };
  } catch (e) {
    if (e instanceof XApiError && (e.status === 400 || e.status === 401)) {
      // The refresh token is dead (revoked or expired): the X account
      // is gone. Drop the row so the next Verify asks to reconnect.
      await deleteXAccount(db, walletAddress);
      return null;
    }
    throw e;
  }
}

// --- Which handle a quest asks the proofer to follow ---
//
// The builder stores an X quest as taskMeta { platform: "x", handle }
// and taskConfig { note: "https://x.com/<handle>", meta: {...} }.
// Seed quests carry the same URL inside a plain taskConfig string.
// Either shape yields the handle; anything else yields null, which the
// caller treats as "not an X follow quest".
export function extractXHandle(taskConfig: unknown, taskMeta: unknown): string | null {
  const meta = (taskMeta ?? null) as Record<string, unknown> | null;
  if (meta && meta.platform === "x" && typeof meta.handle === "string") {
    return normalizeHandle(meta.handle);
  }
  const cfg = (taskConfig ?? null) as Record<string, unknown> | null;
  const note =
    typeof taskConfig === "string"
      ? taskConfig
      : cfg && typeof cfg.note === "string"
        ? cfg.note
        : "";
  const m = note.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})/);
  if (m) return normalizeHandle(m[1]);
  if (meta && typeof meta.handle === "string") return normalizeHandle(meta.handle);
  return null;
}
