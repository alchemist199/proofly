// Gno amino signature verification (Phase 4).
//
// Why this file exists: Adena exposes NO arbitrary message signing.
// The official docs (docs.adena.app, full index in llms.txt) list only
// AddEstablish, GetAccount, DoContract, Sign (amino transaction
// signing), SwitchNetwork, and events. There is no SignMessage or
// personal_sign for a Gno address. So a review decision is authorized
// the only way Adena allows: the creator signs a harmless 1 ugnot
// self-send (/bank.MsgSend from the creator to the creator) whose memo
// carries the decision. Adena's Sign returns the signed document
// WITHOUT broadcasting it, and this server never broadcasts it either.
// The signature still proves the creator owns the wallet, because only
// the owner could have produced it.
//
// What is checked here, every time:
// - the memo is exactly the decision text the server expects
//   ("proofly-review:<decision>:<submissionId>:<wallet>:<timestamp>:<nonce>");
// - the timestamp is at most 10 minutes old, so a captured signature
//   cannot be replayed later;
// - the signed document is on the Onyx testnet (chain_id "onyx-1");
// - the document holds exactly one message, a 1 ugnot self-send, with
//   a tiny ugnot fee, so the signed paper can never move real money;
// - the secp256k1 signature verifies against the public key Adena
//   returned, and the address derived from that key is the creator.
//
// Worst case if a signed document ever leaked: it is a valid signed
// transaction, so anyone holding it COULD broadcast it. What would
// happen then is a 1 ugnot transfer to the creator themselves, plus
// about 1 ugnot of gas. Nothing else can move, because the document
// only ever holds that one self-send. That is the honest risk, and it
// is why the amount is 1 ugnot and not more.
//
// Crypto: secp256k1 from @noble/curves, bech32 from @scure/base,
// sha256 + ripemd160 from node:crypto. No new network calls.

import { createHash } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { bech32 } from "@scure/base";
import { buildReviewMemo, type ReviewDecision } from "./review-memo";

export { REVIEW_DECISIONS } from "./review-memo";
export type { ReviewDecision } from "./review-memo";

export const REVIEW_CHAIN_ID = "onyx-1";
// The MsgSend amount exactly as Adena's own docs write it
// (docs.adena.app, Sign Amino, /bank.MsgSend sample): a string like
// "5000000ugnot". Not a bare number, not a coins array.
export const REVIEW_SELF_SEND_UGNOT = "1ugnot";
export const REVIEW_SIGNATURE_MAX_AGE_MS = 10 * 60 * 1000;

/** The exact text the creator signs for a review decision. */
export { buildReviewMemo };

/**
 * Canonical amino JSON: keys sorted alphabetically at every level,
 * no whitespace. This is the byte layout Cosmos amino signs, so the
 * hash must be computed over exactly this string.
 */
export function aminoJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => aminoJson(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${aminoJson(obj[k])}`).join(",")}}`;
}

function sha256(bytes: Uint8Array): Buffer {
  return createHash("sha256").update(bytes).digest();
}

/** Gno address for a compressed secp256k1 public key (33 bytes). */
export function gnoAddressFromPubkey(pubkey: Uint8Array): string {
  const hash = createHash("ripemd160").update(sha256(pubkey)).digest();
  // The bech32 prefix is "g", not "g1": the "1" in a Gno address is
  // the bech32 separator. encode("g1", ...) would make a 41-char
  // address that no real wallet has.
  return bech32.encode("g", bech32.toWords(hash));
}

export interface AminoSignature {
  pub_key: { type: string; value: string };
  signature: string;
}

export interface SignedAminoDoc {
  msgs: { type: string; value: Record<string, unknown> }[];
  fee?: { amount?: { amount: string; denom: string }[]; gas?: string };
  chain_id?: string;
  memo?: string;
  account_number?: string;
  sequence?: string;
  [key: string]: unknown;
}

function fromBase64(s: string): Uint8Array | null {
  try {
    const b = Buffer.from(s, "base64");
    if (b.length === 0) return null;
    return new Uint8Array(b);
  } catch {
    return null;
  }
}

/**
 * Verify an amino signature over a signed document. Returns the Gno
 * address the signature belongs to, or an error string.
 */
export function verifyAminoSignature(
  doc: SignedAminoDoc,
  sig: AminoSignature
): { ok: true; address: string } | { ok: false; error: string } {
  if (!sig || typeof sig !== "object") return { ok: false, error: "No signature was sent." };
  const pubKey = sig.pub_key;
  if (!pubKey || pubKey.type !== "tendermint/PubKeySecp256k1" || typeof pubKey.value !== "string") {
    return { ok: false, error: "The signature has no secp256k1 public key." };
  }
  const pubkeyBytes = fromBase64(pubKey.value);
  if (!pubkeyBytes || pubkeyBytes.length !== 33) {
    return { ok: false, error: "The public key is not a 33-byte secp256k1 key." };
  }
  if (typeof sig.signature !== "string") {
    return { ok: false, error: "The signature is missing." };
  }
  const sigBytes = fromBase64(sig.signature);
  if (!sigBytes || sigBytes.length !== 64) {
    return { ok: false, error: "The signature is not 64 bytes." };
  }
  const hash = sha256(Buffer.from(aminoJson(doc), "utf8"));
  let valid = false;
  try {
    // prehash: false is REQUIRED: the hash above IS the digest Adena
    // signed. Noble defaults to prehash: true, which would hash it a
    // second time and reject every real Adena signature. lowS: false
    // accepts both low and high S forms; either one proves the key.
    valid = secp256k1.verify(sigBytes, hash, pubkeyBytes, { prehash: false, lowS: false });
  } catch {
    return { ok: false, error: "The signature could not be checked." };
  }
  if (!valid) return { ok: false, error: "The signature does not match this document." };
  return { ok: true, address: gnoAddressFromPubkey(pubkeyBytes) };
}

export interface ReviewSignatureInput {
  walletAddress: string;
  submissionId: string;
  decision: ReviewDecision;
  timestamp: number;
  nonce: string;
  signedDoc: SignedAminoDoc;
  signature: AminoSignature;
}

/**
 * Verify a review-decision signature end to end: fresh timestamp,
 * exact memo, harmless self-send document, Onyx chain, and a signature
 * that belongs to the wallet that claims to decide. Returns the
 * verified address, or an error string in plain words.
 */
export function verifyReviewSignature(
  input: ReviewSignatureInput
): { ok: true; address: string } | { ok: false; error: string } {
  const { walletAddress, submissionId, decision, timestamp, nonce, signedDoc, signature } = input;

  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > REVIEW_SIGNATURE_MAX_AGE_MS) {
    return { ok: false, error: "This approval is too old. Sign it again." };
  }
  if (typeof nonce !== "string" || !/^[0-9a-f]{16,64}$/.test(nonce)) {
    return { ok: false, error: "The approval is missing its one-time code." };
  }
  const expectedMemo = buildReviewMemo(decision, submissionId, walletAddress, timestamp, nonce);
  if (!signedDoc || typeof signedDoc !== "object") {
    return { ok: false, error: "No signed document was sent." };
  }
  if (signedDoc.memo !== expectedMemo) {
    return { ok: false, error: "The signed text does not match this decision." };
  }
  if (signedDoc.chain_id !== REVIEW_CHAIN_ID) {
    return { ok: false, error: "The signature is for a different network." };
  }
  const msgs = signedDoc.msgs;
  if (!Array.isArray(msgs) || msgs.length !== 1) {
    return { ok: false, error: "The signed document holds more than the one self-send." };
  }
  const msg = msgs[0];
  if (msg.type !== "/bank.MsgSend" || typeof msg.value !== "object" || !msg.value) {
    return { ok: false, error: "The signed document is not the expected self-send." };
  }
  const v = msg.value as Record<string, unknown>;
  if (
    v.from_address !== walletAddress ||
    v.to_address !== walletAddress ||
    v.amount !== REVIEW_SELF_SEND_UGNOT
  ) {
    return { ok: false, error: "The signed transfer is not a 1 ugnot self-send." };
  }
  const feeAmounts = signedDoc.fee?.amount;
  if (
    !Array.isArray(feeAmounts) ||
    feeAmounts.length !== 1 ||
    feeAmounts[0].denom !== "ugnot" ||
    !/^\d+$/.test(feeAmounts[0].amount) ||
    Number(feeAmounts[0].amount) > 1000
  ) {
    return { ok: false, error: "The signed document carries an unexpected fee." };
  }
  const checked = verifyAminoSignature(signedDoc, signature);
  if (!checked.ok) return checked;
  if (checked.address !== walletAddress) {
    return { ok: false, error: "The signature belongs to a different wallet." };
  }
  return { ok: true, address: checked.address };
}
