// Adena wallet (the Gno.land browser extension) integration.
// Pattern proven in Meteor Rush / Arena Fantasy, verified against the
// extension source (github.com/onbloc/adena-wallet):
// - window.adena is injected when the extension is installed; if it is
//   missing, send the user to https://adena.app/.
// - adena.AddEstablish("name") whitelists the domain, then
//   adena.GetAccount() returns the connected account.
// - adena.On("changedAccount", cb) fires when the user switches account.
// - adena.Sign signs an amino transaction document WITHOUT broadcasting
//   it. Adena exposes no arbitrary message signing, so review decisions
//   are authorized by signing a 1 ugnot self-send whose memo carries
//   the decision (lib/review-memo.ts). The server checks the signature
//   and never broadcasts the document.
// No password auth in Phase 1: the connected address IS the identity.

import { buildReviewMemo, type ReviewDecision } from "./review-memo";
import type { RealmCallMessage } from "./realm";

export const ADENA_APP_URL = "https://adena.app/";
export const ADENA_NOT_INSTALLED = "ADENA_NOT_INSTALLED";
export const CHAIN_ID = "onyx-1"; // Gno Onyx testnet

declare global {
  interface Window {
    adena?: AdenaApi;
  }
}

export interface AdenaResponse {
  code: number;
  status: string;
  type: string;
  message: string;
  data: any;
}

export interface AdenaApi {
  version?: string;
  AddEstablish: (name: string, chainIds?: string | string[]) => Promise<AdenaResponse>;
  GetAccount: () => Promise<AdenaResponse>;
  // Optional: older extension versions may not have it. Feature-detected
  // at call time, so the app can say so instead of crashing.
  DoContract?: (
    params: { messages: RealmCallMessage[]; memo?: string },
    options?: { withNotification?: boolean; isVisibleResult?: boolean } | boolean
  ) => Promise<AdenaResponse>;
  SwitchNetwork: (chainId: string) => Promise<AdenaResponse>;
  On: (eventName: string, callback: (message: string) => void) => boolean;
  // Optional: older extension versions may not have it. Feature-detected
  // at call time, so the app can say so instead of crashing.
  Sign?: (tx: {
    messages: { type: string; value: Record<string, unknown> }[];
    memo?: string;
  }) => Promise<AdenaResponse>;
}

export function isAdenaInstalled(): boolean {
  try {
    return typeof window !== "undefined" && !!(window as any).adena;
  } catch {
    return false;
  }
}

function getAdena(): AdenaApi {
  const a = (window as any).adena as AdenaApi | undefined;
  if (!a) throw new Error(ADENA_NOT_INSTALLED);
  return a;
}

function isOk(res: AdenaResponse | undefined): boolean {
  if (!res) return false;
  if (res.status === "failure") return false;
  if (typeof res.code === "number" && res.code !== 0) return false;
  return true;
}

function accountFromResponse(res: AdenaResponse): { address: string; chainId: string } {
  const data = (res && res.data) || {};
  const inner = data.data || {};
  const address = data.address || inner.address || "";
  const chainId = data.chainId || data.chain_id || inner.chainId || inner.chain_id || "";
  if (!address) throw new Error("Adena did not return an address.");
  return { address, chainId };
}

export function humanizeAdenaError(err: any): string {
  const text = String((err && err.message) || err || "");
  if (text === ADENA_NOT_INSTALLED || /not installed/i.test(text)) {
    return "Adena wallet is not installed in this browser.";
  }
  if (/user rejected|rejected by user|user denied|denied by user|cancelled by user/i.test(text)) {
    return "You cancelled that in Adena. Nothing was sent.";
  }
  if (/1000|not established|establish/i.test(text)) {
    return "Adena is not connected. Connect it again.";
  }
  if (/account is not initialized|insufficient/i.test(text)) {
    return "Not enough testnet GNOT for this. Get free GNOT from the faucet, then try again.";
  }
  if (/out of gas/i.test(text)) {
    return "The transaction ran out of gas. Try again.";
  }
  if (/sequence mismatch|wrong sequence/i.test(text)) {
    return "That transaction got out of order. Try again.";
  }
  return text || "Adena returned an unknown error.";
}

/** Pull the tx hash out of a DoContract response, whatever shape it came in. */
export function extractTxHash(res: AdenaResponse): string | null {
  const data = (res && res.data) || {};
  const cands = [
    data.hash,
    data.txHash,
    data.transactionHash,
    data.data?.hash,
    data.data?.txHash,
    res?.message,
  ];
  for (const c of cands) {
    if (typeof c !== "string") continue;
    const t = c.trim();
    if (!t) continue;
    // Hex (64 chars, with or without 0x): the shape the server also takes.
    // NOTE: the old pattern was /^0x?[0-9a-fA-F]{64}$/", where "0x?"
    // means a literal "0" plus an optional "x", so it rejected EVERY
    // plain 64-hex hash (and every base64 one). That is why publish
    // always failed after a successful Deposit: the hash was there,
    // the check just never matched it.
    if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(t)) {
      return t.toLowerCase().replace(/^0x/, "");
    }
    // Base64 (44 chars, one trailing =): what Adena actually returns.
    // The old hex-only check rejected every real hash, so doRealmCall
    // threw "did not return its hash" AFTER the Deposit had already
    // landed on-chain, and publish never ran. The server already
    // accepts base64 (normalizeGnoHash); the client must too.
    if (/^[A-Za-z0-9+/]{43}=$/.test(t)) {
      try {
        const bin = atob(t);
        if (bin.length === 32) {
          return Array.from(bin, (ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join("");
        }
      } catch {
        // Not decodable base64: fall through to the next candidate.
      }
    }
  }
  return null;
}

export interface RealmCallResult {
  ok: boolean;
  txHash: string | null;
  error: string | null;
}

/**
 * One realm call, signed and broadcast by Adena. Ported from the proven
 * Meteor Rush pattern: DoContract takes FLAT {messages, memo?}, no tx
 * wrapper, no gas params. Adena simulates the tx itself to set gas, so
 * the fee is shown in Adena's approval popup before anything is signed.
 * The hash returned is the real on-chain hash; the server re-checks it
 * before the database changes.
 *
 * Throws a plain-words error when Adena is missing or too old to send
 * a contract call.
 */
export async function doRealmCall(message: RealmCallMessage, memo?: string): Promise<RealmCallResult> {
  const adena = getAdena();
  if (typeof adena.DoContract !== "function") {
    throw new Error("This Adena version cannot send realm transactions. Update Adena and try again.");
  }
  let res: AdenaResponse;
  try {
    res = await adena.DoContract({ messages: [message], ...(memo ? { memo } : {}) });
  } catch (e) {
    throw new Error(humanizeAdenaError(e));
  }
  if (!isOk(res)) {
    throw new Error(humanizeAdenaError(res?.message || "Adena refused the transaction."));
  }
  const data = (res && res.data) || {};
  // A failed check/deliver inside an otherwise ok response still means
  // nothing went through. Check both casings, like Meteor Rush does.
  for (const c of [data.checkTx, data.check_tx, data.deliverTx, data.deliver_tx]) {
    const base = c?.ResponseBase ?? c;
    if (base && base.Error) {
      throw new Error(humanizeAdenaError(String(base.Log || base.Info || "The transaction failed on-chain.")));
    }
  }
  const txHash = extractTxHash(res);
  if (!txHash) {
    throw new Error("Adena sent the transaction but did not return its hash. Check Adena, then try again.");
  }
  return { ok: true, txHash, error: null };
}

/** Full connect: establish + read the account, switching to Onyx if needed. */
export async function connectAdena(): Promise<{ address: string }> {
  const adena = getAdena();
  await establish(adena);
  let acct = accountFromResponse(await adena.GetAccount());
  if (acct.chainId && acct.chainId !== CHAIN_ID) {
    const sw = await adena.SwitchNetwork(CHAIN_ID);
    if (!isOk(sw)) throw new Error("Please switch Adena to the Onyx network and try again.");
    acct = accountFromResponse(await adena.GetAccount());
  }
  return { address: acct.address };
}

/**
 * Establish the domain. Adena answers "The account is already connected
 * to this website." when the domain is already established: that is NOT
 * a failure, it means we can skip straight to GetAccount. Without this
 * check the app shows a red error and stays disconnected even though
 * Adena is ready (user-reported bug 2026-12-01).
 */
async function establish(adena: AdenaApi): Promise<void> {
  const already = (text: string) => /already connected|already established/i.test(text);
  let est: AdenaResponse | undefined;
  try {
    est = await adena.AddEstablish("Proofly");
  } catch (e) {
    if (already(String((e as Error)?.message || e || ""))) return;
    throw new Error(humanizeAdenaError(e));
  }
  if (!isOk(est)) {
    const msg = String(est?.message || "");
    if (already(msg)) return;
    throw new Error(humanizeAdenaError(msg || "Adena refused the connection."));
  }
}

/** Silent reconnect for boot: GetAccount first (works when already established). */
export async function reconnectAdena(): Promise<{ address: string }> {
  const adena = getAdena();
  try {
    const acct = accountFromResponse(await adena.GetAccount());
    if (acct.chainId && acct.chainId !== CHAIN_ID) {
      const sw = await adena.SwitchNetwork(CHAIN_ID);
      if (!isOk(sw)) throw new Error("Please switch Adena to the Onyx network and try again.");
      return accountFromResponse(await adena.GetAccount());
    }
    return acct;
  } catch (e) {
    throw new Error(humanizeAdenaError(e));
  }
}

/** Subscribe to account changes. Returns false when Adena is missing. */
export function onAdenaAccountChanged(cb: (address: string) => void): boolean {
  try {
    const adena = (window as any).adena as AdenaApi | undefined;
    if (!adena || typeof adena.On !== "function") return false;
    return adena.On("changedAccount", (message: string) => {
      try {
        const parsed = JSON.parse(message);
        const address = parsed?.data?.address || parsed?.address || "";
        cb(address || "");
      } catch {
        cb("");
      }
    });
  } catch {
    return false;
  }
}

export interface ReviewSignature {
  timestamp: number;
  nonce: string;
  signedDoc: unknown;
  signature: unknown;
}

/**
 * Ask Adena to sign a review decision. This does NOT send anything:
 * Adena signs a 1 ugnot transfer from the creator to themselves, with
 * the decision written in the memo, and returns the signed paper. The
 * server checks the signature and never broadcasts it, so the 1 ugnot
 * never moves. Adena will still show its normal signing screen, and
 * the creator can cancel it there.
 *
 * Throws a plain-words error when Adena is missing or too old to sign.
 */
export async function signReviewDecision(
  address: string,
  decision: ReviewDecision,
  submissionId: string
): Promise<ReviewSignature> {
  const adena = getAdena();
  if (typeof adena.Sign !== "function") {
    throw new Error("This Adena version cannot sign approvals. Update Adena and try again.");
  }
  const timestamp = Date.now();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const memo = buildReviewMemo(decision, submissionId, address, timestamp, nonce);
  const res = await adena.Sign({
    messages: [
      {
        type: "/bank.MsgSend",
        value: { from_address: address, to_address: address, amount: "1ugnot" },
      },
    ],
    memo,
  });
  if (!isOk(res)) {
    throw new Error(humanizeAdenaError(res?.message || "Adena refused to sign."));
  }
  const data = (res && res.data) || {};
  const signedDoc = data.signed ?? data.document;
  const signature = data.signature;
  if (!signedDoc || !signature) {
    throw new Error("Adena signed, but did not return the signed paper. Try again.");
  }
  return { timestamp, nonce, signedDoc, signature };
}
