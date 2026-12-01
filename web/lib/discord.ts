// Discord API client, server-only. Mirrors lib/x.ts.
//
// Discord OAuth is FREE: no per-request charge, no credits, only
// rate limits (the reason it exists alongside X, whose follow checks
// are pay-per-use). The calls used here:
// - POST /oauth2/token (authorization_code / refresh_token grants)
// - POST /oauth2/token/revoke
// - GET /users/@me (identify scope)
// - GET /users/@me/guilds (guilds scope, paginated, max 200 a page)
// - GET /invites/{code} (public, no auth: invite code -> guild id)
//
// There is no single "is this user in this guild" endpoint for a
// user token, so membership is tested against the proofer's own
// guild list, paged until the guild is found or the list ends.
// Invite codes are cached in the database (DiscordInviteCache) so
// the public lookup runs once per invite, not once per Verify click.

import type { PrismaClient } from "@prisma/client";

// OAuth scopes: read the proofer's own profile, and read which
// servers they are in. No refresh scope is needed: Discord returns
// a refresh token when offline access applies to the grant.
export const DISCORD_SCOPES = "identify guilds";

// How many pages of the guild list one Verify click may scan.
// 10 pages x 200 guilds is far past any real proofer's server count;
// the scan stops the moment the guild is found.
export const DISCORD_GUILD_CHECK_MAX_PAGES = Number(
  process.env.DISCORD_GUILD_CHECK_MAX_PAGES ?? 10
);
const DISCORD_GUILD_PAGE_SIZE = 200;
const DISCORD_CALL_TIMEOUT_MS = 15000;

export class DiscordApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class DiscordNotConfiguredError extends Error {
  constructor() {
    super("Discord sign-in is not set up yet.");
  }
}

export interface DiscordConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function getDiscordConfig(): DiscordConfig | null {
  const clientId = process.env.DISCORD_CLIENT_ID?.trim();
  const clientSecret = process.env.DISCORD_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri:
      process.env.DISCORD_REDIRECT_URI?.trim() ||
      "https://proofly-gno.vercel.app/api/auth/discord/callback",
  };
}

// Base URLs are overridable so tests can point at a mock Discord
// server. Production defaults: API on discord.com/api, authorize on
// discord.com/oauth2/authorize.
function discordApiBase(): string {
  return (process.env.DISCORD_API_BASE_URL?.trim() || "https://discord.com/api").replace(/\/$/, "");
}
function discordAuthorizeBase(): string {
  return (
    process.env.DISCORD_AUTHORIZE_URL?.trim() || "https://discord.com/oauth2/authorize"
  ).replace(/\/$/, "");
}

export function buildAuthorizeUrl(cfg: DiscordConfig, state: string): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: DISCORD_SCOPES,
    state,
  });
  return `${discordAuthorizeBase()}?${q.toString()}`;
}

interface DiscordTokenResponse {
  token_type?: string;
  expires_in?: number;
  access_token: string;
  refresh_token?: string;
  scope?: string;
}

async function tokenRequest(
  cfg: DiscordConfig,
  params: Record<string, string>
): Promise<DiscordTokenResponse> {
  const body = new URLSearchParams(params);
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  let res: Response;
  try {
    res = await fetch(`${discordApiBase()}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body,
      signal: AbortSignal.timeout(DISCORD_CALL_TIMEOUT_MS),
    });
  } catch {
    throw new DiscordApiError(502, "Discord did not answer. Try again.");
  }
  if (!res.ok) {
    const detail = await shortErrorDetail(res);
    throw new DiscordApiError(res.status, `Discord refused the sign-in (${detail}).`);
  }
  const data = (await res.json()) as DiscordTokenResponse;
  if (!data.access_token) throw new DiscordApiError(502, "Discord answered without a token.");
  return data;
}

export async function exchangeCode(
  cfg: DiscordConfig,
  code: string
): Promise<DiscordTokenResponse> {
  return tokenRequest(cfg, {
    grant_type: "authorization_code",
    code,
    redirect_uri: cfg.redirectUri,
  });
}

export async function refreshAccessToken(
  cfg: DiscordConfig,
  refreshToken: string
): Promise<DiscordTokenResponse> {
  return tokenRequest(cfg, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

export async function revokeToken(cfg: DiscordConfig, token: string): Promise<void> {
  const body = new URLSearchParams({ token });
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  try {
    await fetch(`${discordApiBase()}/oauth2/token/revoke`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body,
      signal: AbortSignal.timeout(DISCORD_CALL_TIMEOUT_MS),
    });
  } catch {
    // Revocation is best effort: the stored tokens are deleted anyway.
  }
}

async function shortErrorDetail(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { message?: string; error_description?: string; error?: string };
    return data.message ?? data.error_description ?? data.error ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function discordGet(
  path: string,
  accessToken?: string
): Promise<{ status: number; data: unknown }> {
  let res: Response;
  try {
    res = await fetch(`${discordApiBase()}${path}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      signal: AbortSignal.timeout(DISCORD_CALL_TIMEOUT_MS),
    });
  } catch {
    throw new DiscordApiError(502, "Discord did not answer. Try again.");
  }
  if (!res.ok) {
    const detail = await shortErrorDetail(res);
    throw new DiscordApiError(res.status, detail);
  }
  return { status: res.status, data: await res.json() };
}

export interface DiscordMe {
  id: string;
  username: string;
}

export async function getMe(accessToken: string): Promise<DiscordMe> {
  const { data } = await discordGet("/users/@me", accessToken);
  const me = data as DiscordMe;
  if (!me?.id || !me?.username) throw new DiscordApiError(502, "Discord answered without a profile.");
  return me;
}

// Page through the proofer's own guild list looking for one guild.
// Stops the moment the guild is found.
export async function isGuildMember(
  guildId: string,
  accessToken: string
): Promise<{ member: boolean; scanned: number }> {
  let scanned = 0;
  let after: string | undefined;
  for (let page = 0; page < DISCORD_GUILD_CHECK_MAX_PAGES; page++) {
    const q = new URLSearchParams({ limit: String(DISCORD_GUILD_PAGE_SIZE) });
    if (after) q.set("after", after);
    const { data } = await discordGet(`/users/@me/guilds?${q.toString()}`, accessToken);
    const rows = (data as { id: string }[] | null) ?? [];
    scanned += rows.length;
    if (rows.some((g) => g.id === guildId)) {
      return { member: true, scanned };
    }
    if (rows.length < DISCORD_GUILD_PAGE_SIZE) return { member: false, scanned };
    after = rows[rows.length - 1].id;
  }
  return { member: false, scanned };
}

export interface InviteResolution {
  guildId: string;
  guildName: string | null;
}

// Resolve a Discord invite code to its guild, cached in the
// database so the public lookup runs once per invite, not once
// per Verify click. A code Discord does not know is a 404, which
// the caller treats as "cannot prove", never as "not a member".
export async function resolveGuildId(
  db: PrismaClient,
  code: string
): Promise<InviteResolution> {
  const normalized = code.trim();
  if (!normalized) throw new DiscordApiError(400, "That Discord invite does not look right.");
  const cached = await db.discordInviteCache.findUnique({ where: { code: normalized } });
  if (cached) return { guildId: cached.guildId, guildName: cached.guildName };
  const { data } = await discordGet(`/invites/${encodeURIComponent(normalized)}`);
  const body = data as { guild?: { id?: string; name?: string } };
  if (!body?.guild?.id) throw new DiscordApiError(404, "No Discord server for that invite.");
  await db.discordInviteCache.upsert({
    where: { code: normalized },
    update: { guildId: body.guild.id, guildName: body.guild.name ?? null, fetchedAt: new Date() },
    create: { code: normalized, guildId: body.guild.id, guildName: body.guild.name ?? null },
  });
  return { guildId: body.guild.id, guildName: body.guild.name ?? null };
}

// --- Stored Discord accounts ---

export interface StoredDiscordAccount {
  walletAddress: string;
  discordUserId: string;
  username: string;
  accessToken: string;
  refreshToken: string | null;
  scope: string | null;
  expiresAt: Date | null;
}

export async function getDiscordAccount(
  db: PrismaClient,
  walletAddress: string
): Promise<StoredDiscordAccount | null> {
  return db.discordAccount.findUnique({ where: { walletAddress } });
}

export async function upsertDiscordAccount(
  db: PrismaClient,
  walletAddress: string,
  me: DiscordMe,
  tokens: DiscordTokenResponse
): Promise<void> {
  await db.discordAccount.upsert({
    where: { walletAddress },
    update: {
      discordUserId: me.id,
      username: me.username,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      scope: tokens.scope ?? DISCORD_SCOPES,
      expiresAt: tokens.expires_in
        ? new Date(Date.now() + tokens.expires_in * 1000)
        : null,
    },
    create: {
      walletAddress,
      discordUserId: me.id,
      username: me.username,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      scope: tokens.scope ?? DISCORD_SCOPES,
      expiresAt: tokens.expires_in
        ? new Date(Date.now() + tokens.expires_in * 1000)
        : null,
    },
  });
}

export async function deleteDiscordAccount(db: PrismaClient, walletAddress: string): Promise<void> {
  await db.discordAccount.deleteMany({ where: { walletAddress } });
}

// A usable access token for this wallet, refreshing it first when it
// is expired (or about to expire). Returns null when there is no
// Discord account or the refresh token is dead: the caller treats
// that as "not connected" and never fakes a check. Throws on a
// transient Discord failure so the caller can fall back to manual
// review instead of guessing.
export async function getValidAccessToken(
  db: PrismaClient,
  cfg: DiscordConfig,
  walletAddress: string
): Promise<{ token: string; discordUserId: string; username: string } | null> {
  const account = await getDiscordAccount(db, walletAddress);
  if (!account) return null;
  const fresh =
    account.expiresAt && account.expiresAt.getTime() - Date.now() > 60_000;
  if (fresh) {
    return { token: account.accessToken, discordUserId: account.discordUserId, username: account.username };
  }
  if (!account.refreshToken) {
    // No refresh token and the access token is stale: treat as not
    // connected rather than using a token that may already be dead.
    return null;
  }
  try {
    const tokens = await refreshAccessToken(cfg, account.refreshToken);
    await db.discordAccount.update({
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
    return { token: tokens.access_token, discordUserId: account.discordUserId, username: account.username };
  } catch (e) {
    if (e instanceof DiscordApiError && (e.status === 400 || e.status === 401)) {
      // The refresh token is dead (revoked or expired): the Discord
      // account is gone. Drop the row so the next Verify asks to
      // reconnect.
      await deleteDiscordAccount(db, walletAddress);
      return null;
    }
    throw e;
  }
}

// --- Which invite a quest asks the proofer to join ---
//
// The builder stores a Discord quest as taskMeta { platform:
// "discord", inviteUrl } and taskConfig "Invite: <url> ...". Seed
// quests carry the same URL inside a plain taskConfig string.
// Either shape yields the invite code; anything else yields null,
// which the caller treats as "not a Discord join quest".
const INVITE_RE = /(?:discord\.gg|discord\.com\/invite)\/([A-Za-z0-9_-]+)/;

export function extractDiscordInvite(taskConfig: unknown, taskMeta: unknown): string | null {
  const meta = (taskMeta ?? null) as Record<string, unknown> | null;
  if (meta && typeof meta.inviteUrl === "string") {
    const m = meta.inviteUrl.match(INVITE_RE);
    if (m) return m[1];
  }
  const cfg = (taskConfig ?? null) as Record<string, unknown> | null;
  const note =
    typeof taskConfig === "string"
      ? taskConfig
      : cfg && typeof cfg.note === "string"
        ? cfg.note
        : "";
  const m = note.match(INVITE_RE);
  if (m) return m[1];
  return null;
}
