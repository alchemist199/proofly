// Server-side Gno reads + tx verification (Onyx testnet).
// The app never trusts a tx hash a browser sends at face value: every
// hash is re-read from the Onyx RPC and checked field by field before
// the database changes. A hash that is missing, failed, or for a
// different call is refused with a plain-words error.
//
// What /tx?hash= returns (verified against a real tx on 2026-12-01):
//   result.tx_result.ResponseBase.Error is null on success, and
//   Log reads "msg:0,success:true,...". result.tx is the base64 amino
//   tx bytes. Inside those bytes the call is a protobuf MsgCall:
//   field 1 caller, field 2 send on the current chain (field 3 on
//   older txs), field 4 pkg_path, field 5 func, field 6 args
//   (repeated strings). The send is one coin string, "20000000ugnot".
//   It is parsed as real protobuf, not by scanning printable text:
//   tag bytes like 0x2a ("*") and 0x32 ("2") are printable ASCII, so
//   string scanning merges the func with the first arg. The gas fee
//   ("20000ugnot" etc.) sits near the end, after the signature, so
//   the sent amount is read from the MsgCall send field only. The RPC
//   drops connections sometimes, so every read retries.

import { createHash } from "crypto";
import { REALM_PKGPATH, REALM_GETTERS, realmRenderPath } from "./realm";

export const GNO_RPC_URL = "https://rpc.latest.testnets.gno.land";
export const GNO_CHAIN_ID = "onyx-1";

const FETCH_TIMEOUT_MS = 15000;

async function fetchJson(url: string, tries = 3): Promise<unknown> {
  let lastErr: unknown = null;
  for (let i = 0; i < tries; i += 1) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error(`Chain read failed (HTTP ${res.status}).`);
      return (await res.json()) as unknown;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Chain read failed.");
}

// A Gno tx hash in either shape the world hands us, normalized to
// lowercase hex (the shape the database stores and /tx?hash= wants).
// Adena and gnokey report hashes in BASE64 (44 chars, 32 bytes, e.g.
// "Vxm+DJ3WHHIyk7hmMUkr6dHXtSkIsfUPTrN8Dhgei2s="), while the RPC and
// the EVM side use 64 hex chars. The old code only accepted hex, so a
// real Adena hash was refused as "missing" before it was ever checked
// on-chain. Accepts hex (with or without 0x) or base64, nothing else.
export function normalizeGnoHash(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const raw = v.trim();
  if (!raw) return null;
  const h = raw.toLowerCase().replace(/^0x/, "");
  if (/^[0-9a-f]{64}$/.test(h)) return h;
  if (/^[A-Za-z0-9+/]{43}=$/.test(raw)) {
    try {
      const bytes = Buffer.from(raw, "base64");
      if (bytes.length === 32) return bytes.toString("hex");
    } catch {
      return null;
    }
  }
  return null;
}

export interface GnoTxCheck {
  ok: boolean;
  hash: string;
  height: number;
  // The MsgCall the tx actually made, when it could be read.
  func: string | null;
  pkgPath: string | null;
  caller: string | null;
  sentUgnot: number | null;
  args: string[];
  error: string | null;
}

// Read one protobuf varint starting at `at`. Returns the value and
// the position just past it.
function readVarint(raw: Buffer, at: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let i = at;
  while (i < raw.length) {
    const b = raw[i];
    i += 1;
    value += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return { value, next: i };
}

// Read the fields of one protobuf message. Calls `onField` for every
// field: tag number, wire type, and the raw value bytes (for wire
// type 2) or the varint value (for wire type 0). Stops at `end`.
function readFields(
  raw: Buffer,
  start: number,
  end: number,
  onField: (field: number, wire: number, value: Buffer | number) => void
): void {
  let at = start;
  while (at < end) {
    const tag = raw[at];
    at += 1;
    const field = tag >> 3;
    const wire = tag & 7;
    if (wire === 0) {
      const v = readVarint(raw, at);
      at = v.next;
      onField(field, wire, v.value);
    } else if (wire === 2) {
      const len = readVarint(raw, at);
      at = len.next;
      onField(field, wire, raw.subarray(at, at + len.value));
      at += len.value;
    } else {
      return;
    }
  }
}

// Pull the MsgCall out of raw amino tx bytes. Returns null when the
// bytes do not hold a /vm.m_call at all. Exported for the unit tests:
// the proof script feeds it a real on-chain tx and checks the fields.
//
// The bytes are parsed as real amino/protobuf, not as printable
// strings: tag bytes like 0x2a ("*") and 0x32 ("2") are printable
// ASCII, so string scanning merges the func with the first arg and
// the pkgpath with its tag. The MsgCall shape, read off real txs:
// field 1 caller, field 2 send on the current chain (field 3 on
// older txs, e.g. the brinewar Answer tx 9c0cc8dc...), field 4
// pkg_path, field 5 func, field 6 args (repeated strings). The send
// is one coin string, "20000000ugnot".
export function parseMsgCall(raw: Buffer): {
  caller: string;
  sentUgnot: number | null;
  pkgPath: string;
  func: string;
  args: string[];
} | null {
  const callAt = raw.indexOf(Buffer.from("/vm.m_call", "utf8"));
  if (callAt < 0) return null;
  // The type URL sits in an Any: the MsgCall value is field 2 after it.
  // Walk the fields once, keeping the value slice.
  let msgStart = -1;
  let msgEnd = -1;
  let at = callAt + "/vm.m_call".length;
  while (at < raw.length) {
    const tag = raw[at];
    at += 1;
    const field = tag >> 3;
    const wire = tag & 7;
    if (wire === 0) {
      const v = readVarint(raw, at);
      at = v.next;
    } else if (wire === 2) {
      const len = readVarint(raw, at);
      at = len.next;
      if (field === 2 && msgStart < 0) {
        msgStart = at;
        msgEnd = at + len.value;
        break;
      }
      at += len.value;
    } else {
      return null;
    }
  }
  if (msgStart < 0 || msgEnd < 0) return null;
  let caller = "";
  let sendRaw = "";
  let pkgPath = "";
  let func = "";
  const args: string[] = [];
  readFields(raw, msgStart, msgEnd, (field, wire, value) => {
    if (wire !== 2 || !Buffer.isBuffer(value)) return;
    const s = value.toString("utf8");
    if (field === 1) caller = s;
    // Send sits in field 2 on the current chain (proven on a real
    // Deposit tx: field 2 = "8000000ugnot"). Older txs carry it in
    // field 3 instead (proven on the brinewar Answer tx 9c0cc8dc...:
    // field 3 = "20000000ugnot"). Accept either, field 2 first.
    else if (field === 2) sendRaw = s;
    else if (field === 3 && !sendRaw) sendRaw = s;
    else if (field === 4) pkgPath = s;
    else if (field === 5) func = s;
    else if (field === 6) args.push(s);
  });
  if (!caller || !pkgPath || !func) return null;
  // Send is one coin string, "20000000ugnot". Missing means nothing sent.
  const sendMatch = sendRaw.match(/^(\d+)ugnot$/);
  const sentUgnot = sendMatch ? Number(sendMatch[1]) : 0;
  return { caller, sentUgnot, pkgPath, func, args };
}

export async function fetchGnoTx(hash: string): Promise<GnoTxCheck> {
  const h = normalizeGnoHash(hash) ?? "";
  if (!h) {
    return { ok: false, hash: "", height: 0, func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "That does not look like a transaction hash." };
  }
  let json: unknown;
  try {
    json = await fetchJson(`${GNO_RPC_URL}/tx?hash=0x${h}`);
  } catch {
    return { ok: false, hash: h, height: 0, func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "The chain did not answer. Try again in a moment." };
  }
  const result = (json as { result?: unknown; error?: { message?: string; data?: string } } | null)?.result as
    | {
        hash?: string;
        height?: string;
        tx?: string;
        tx_result?: { ResponseBase?: { Error?: unknown; Log?: string } };
      }
    | undefined;
  const rpcErr = (json as { error?: { message?: string; data?: string } } | null)?.error;
  if (!result || rpcErr) {
    return { ok: false, hash: h, height: 0, func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "The chain has no transaction with that hash yet. It may still be on its way, try again in a moment." };
  }
  const base = result.tx_result?.ResponseBase;
  if (base?.Error) {
    return { ok: false, hash: h, height: Number(result.height ?? 0), func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "That transaction failed on-chain. Nothing it tried to do went through." };
  }
  if (typeof base?.Log === "string" && !/success:true/.test(base.Log)) {
    return { ok: false, hash: h, height: Number(result.height ?? 0), func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "That transaction did not succeed on-chain." };
  }
  if (!result.tx) {
    return { ok: false, hash: h, height: Number(result.height ?? 0), func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "The chain returned the transaction without its contents." };
  }
  const raw = Buffer.from(result.tx, "base64");
  // The hash must be the sha256 of the tx bytes: a hash for a
  // different transaction is refused even if that tx is fine.
  const actual = createHash("sha256").update(raw).digest("hex");
  if (actual !== h) {
    return { ok: false, hash: h, height: Number(result.height ?? 0), func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "That hash does not match the transaction the chain returned." };
  }
  const call = parseMsgCall(raw);
  if (!call) {
    return { ok: false, hash: h, height: Number(result.height ?? 0), func: null, pkgPath: null, caller: null, sentUgnot: null, args: [], error: "That transaction is not a realm call." };
  }
  return {
    ok: true,
    hash: h,
    height: Number(result.height ?? 0),
    func: call.func,
    pkgPath: call.pkgPath,
    caller: call.caller,
    sentUgnot: call.sentUgnot,
    args: call.args,
    error: null,
  };
}

// Wait for a tx to show up on-chain (fresh Adena broadcasts take a
// few seconds). Polls /tx until it lands or the wait runs out.
export async function waitForGnoTx(hash: string, timeoutMs = 30000): Promise<GnoTxCheck> {
  const deadline = Date.now() + timeoutMs;
  let last: GnoTxCheck | null = null;
  for (;;) {
    last = await fetchGnoTx(hash);
    if (last.ok || (last.error && !/no transaction with that hash/.test(last.error))) return last;
    if (Date.now() >= deadline) return last;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export interface ExpectedRealmCall {
  func: string;
  campaignId: string;
  caller?: string;
  // Exact ugnot sent with the call, or null when any send is fine.
  // For Join this is 1,000,000 (or 0 when waived); for Deposit it is
  // pool + fee + gas.
  sentUgnot?: number | null;
  // Args after the campaign id, when the call carries more (Deposit:
  // pool, fee, gas, winners, end; Unstake: fee).
  extraArgs?: string[];
}

// Check a fetched tx against the call it was supposed to be. One
// mismatch is a refusal, with a plain-words reason.
export function checkRealmCall(
  tx: GnoTxCheck,
  expected: ExpectedRealmCall
): { ok: true } | { ok: false; error: string } {
  if (!tx.ok) return { ok: false, error: tx.error ?? "That transaction could not be checked." };
  if (tx.pkgPath !== REALM_PKGPATH) {
    return { ok: false, error: "That transaction did not call the Proofly realm." };
  }
  if (tx.func !== expected.func) {
    return { ok: false, error: `That transaction called ${tx.func ?? "something else"}, not ${expected.func}.` };
  }
  // Calls without a campaign id (Stake) pass "" and skip this check.
  if (expected.campaignId && tx.args[0] !== expected.campaignId) {
    return { ok: false, error: "That transaction is for a different campaign." };
  }
  if (expected.caller && tx.caller !== expected.caller) {
    return { ok: false, error: "That transaction was sent by a different wallet." };
  }
  if (expected.sentUgnot !== undefined && expected.sentUgnot !== null) {
    if (tx.sentUgnot !== expected.sentUgnot) {
      return {
        ok: false,
        error: `That transaction sent ${tx.sentUgnot ?? "an unreadable"} ugnot, not the ${expected.sentUgnot} ugnot this step needs.`,
      };
    }
  }
  if (expected.extraArgs) {
    for (let i = 0; i < expected.extraArgs.length; i += 1) {
      if (tx.args[1 + i] !== expected.extraArgs[i]) {
        return { ok: false, error: "That transaction carries different amounts than this campaign needs." };
      }
    }
  }
  return { ok: true };
}

// ---- Realm reads (no wallet) ----
// Render is read through vm/qrender: data is hex("<pkgpath>:<path>").
// The getter names live in lib/realm.ts REALM_GETTERS, one place.

function toHex(s: string): string {
  return Buffer.from(s, "utf8").toString("hex");
}

function fromBase64(b64: string): string {
  return Buffer.from(b64, "base64").toString("utf8");
}

export async function readRealmRender(path: string): Promise<string | null> {
  try {
    const data = `0x${toHex(`${REALM_PKGPATH}:${path}`)}`;
    const json = (await fetchJson(
      `${GNO_RPC_URL}/abci_query?path=%22vm%2Fqrender%22&data=${data}`,
      2
    )) as {
      result?: { response?: { ResponseBase?: { Data?: string; Error?: unknown; Log?: string } } };
    };
    const base = json.result?.response?.ResponseBase;
    if (!base || base.Error) return null;
    if (!base.Data) return null;
    return fromBase64(base.Data);
  } catch {
    return null;
  }
}

export async function readRealmCampaign(campaignId: string): Promise<string | null> {
  return readRealmRender(realmRenderPath(REALM_GETTERS.campaign, campaignId));
}

export interface RealmCampaignRender {
  creator: string;
  poolUgnot: number;
  winnerCount: number;
  endUnix: number;
}

// Parse the "campaign/<id>" render into the fields a publish check
// needs. The realm prints exactly:
//   Campaign <id>
//   Creator: <g1...>
//   Pool: <n> ugnot
//   Gas budget left: <n> ugnot
//   Gas spent on rebates: <n> ugnot
//   Winner count: <n>
//   Ends (unix): <n>
//   Not drawn yet.
//   Entries (N):
// Null when the render is missing or any line does not parse, so a
// caller never treats a half-read render as proof.
export function parseRealmCampaign(render: string | null): RealmCampaignRender | null {
  if (!render) return null;
  const creator = /^Creator: (\S+)$/m.exec(render)?.[1];
  const pool = /^Pool: (\d+) ugnot$/m.exec(render)?.[1];
  const winners = /^Winner count: (\d+)$/m.exec(render)?.[1];
  const ends = /^Ends \(unix\): (\d+)$/m.exec(render)?.[1];
  if (!creator || pool === undefined || winners === undefined || ends === undefined) return null;
  const poolUgnot = Number(pool);
  const winnerCount = Number(winners);
  const endUnix = Number(ends);
  if (!Number.isFinite(poolUgnot) || !Number.isFinite(winnerCount) || !Number.isFinite(endUnix)) return null;
  return { creator, poolUgnot, winnerCount, endUnix };
}

export async function readRealmWinners(campaignId: string): Promise<string | null> {
  // The realm has no "winners/" render path: the winner list is inside
  // the campaign render, between the "Winners (N):" marker and the
  // "Entries (N):" marker that follows it. Slice exactly that section
  // out, so the creator address (printed above) and the full entry list
  // (printed below) are never counted as winners.
  const rendered = await readRealmRender(realmRenderPath(REALM_GETTERS.winners, campaignId));
  if (!rendered) return null;
  const start = rendered.indexOf("Winners (");
  if (start === -1) return null;
  const end = rendered.indexOf("Entries (", start);
  return end === -1 ? rendered.slice(start) : rendered.slice(start, end);
}

export async function readRealmStake(wallet: string): Promise<string | null> {
  return readRealmRender(realmRenderPath(REALM_GETTERS.stake, wallet));
}

// Winners out of realm text: every g1 address on its own line (or
// comma separated). Only real addresses count; anything else is
// ignored, and an empty result means "could not read", never "no winners".
export function parseWinners(text: string, maxWinners: number): string[] {
  const found = text.match(/g1[a-z0-9]{38}/g) ?? [];
  const unique = [...new Set(found)];
  if (unique.length === 0 || unique.length > maxWinners) return [];
  return unique;
}

// Winners out of a Draw tx result: the realm answers the call, and
// its return value lands in tx_result ResponseBase Data (base64).
// Same address scan as the Render read.
export async function readWinnersFromTx(hash: string, maxWinners: number): Promise<string[]> {
  const h = normalizeGnoHash(hash) ?? "";
  if (!h) return [];
  try {
    const json = (await fetchJson(`${GNO_RPC_URL}/tx?hash=0x${h}`, 2)) as {
      result?: { tx_result?: { ResponseBase?: { Data?: string } } };
    };
    const data = json.result?.tx_result?.ResponseBase?.Data;
    if (!data) return [];
    return parseWinners(fromBase64(data), maxWinners);
  } catch {
    return [];
  }
}
