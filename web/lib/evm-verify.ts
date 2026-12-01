// Server-side EVM verification (Base Sepolia / Eth Sepolia only).
// Uses the PROVEN verifier from ~/workspace/questflow/evm-proof/
// (VERIFICATION-SPEC.md, proven 7/7 against real historical USDC
// transfers on both testnets, 2026-12-01): the receipt already holds
// the logs, so verification never depends on eth_getLogs (which
// returns 403 on sepolia.base.org).
//
// The checks, in order, fail fast with a code:
//   NOT_MINED, REVERTED, NO_TRANSFER_LOG, MISMATCH, UNCONFIRMED, VERIFIED.
// What is NOT checked (proven wrong live):
//   - receipt.to == token is NOT required. Real transfers are often
//     routed through a contract (router/aggregator): receipt.to is the
//     router, while the token contract still emits the exact Transfer
//     log. The log's address field is set by the EVM and cannot be
//     faked, so it is the authoritative check.
//   - receipt.from is NOT checked against the expected sender. For
//     routed transfers the tx sender differs from the token holder.
//     The LOG's from (topics[1]) is checked instead.
//   - Amounts are compared EXACT in raw units (BigInt), never floats:
//     100 USDC = 100_000_000n.
//   - minConfirmations 12 by default (~2.4 s on Base Sepolia).
//
// TESTNET ONLY. Chain 8453 (Base mainnet) is refused outright.

import { EVM_NETWORKS, getEvmNetwork, type EvmNetworkId } from "./evm-networks";
import { PLATFORM_EVM_ADDRESS } from "./realm";

export const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const TESTNET_CHAIN_IDS = [84532, 11155111];
export const DEFAULT_MIN_CONFIRMATIONS = 12;

async function rpcCall(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status} from ${rpcUrl}`);
    const data = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (data.error) throw new Error(`RPC ${method}: ${data.error.message}`);
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

export function isTestnetChainId(chainId: number): boolean {
  return TESTNET_CHAIN_IDS.includes(chainId);
}

export function networkForChainId(chainId: number): { network: (typeof EVM_NETWORKS)[number]; rpcUrl: string } | null {
  const network = EVM_NETWORKS.find((n) => n.chainId === chainId);
  if (!network || !isTestnetChainId(chainId)) return null;
  return { network, rpcUrl: network.rpcUrl };
}

export function evmNetworkIdForChain(chainId: number): EvmNetworkId | null {
  if (chainId === 84532) return "base-sepolia";
  if (chainId === 11155111) return "eth-sepolia";
  return null;
}

export function tokenAddressFor(chainId: number, symbol: "USDC" | "USDT"): string | null {
  const id = evmNetworkIdForChain(chainId);
  if (!id) return null;
  const net = getEvmNetwork(id);
  if (net.chainId !== chainId) return null;
  return net.tokens.find((t) => t.symbol === symbol)?.address ?? null;
}

export function platformEvmAddress(): string {
  return PLATFORM_EVM_ADDRESS;
}

// Human amount to base units (USDC/USDT: 6 decimals). Exact: a
// fractional base unit is refused instead of rounded.
export function toBaseUnits(amount: number, decimals = 6): bigint | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const scaled = Math.round(amount * 10 ** decimals);
  if (Math.abs(scaled / 10 ** decimals - amount) > 1e-9) return null;
  return BigInt(scaled);
}

export interface VerifyParams {
  txHash: string;
  token: string; // ERC-20 contract address
  expectedFrom: string;
  expectedTo: string;
  expectedAmountRaw: bigint; // exact raw units, e.g. 100 USDC = 100_000_000n
  minConfirmations?: number; // default 12, 0 to skip
}

export type VerifyResult =
  | { ok: true; code: "VERIFIED"; detail: string; blockNumber: number; logIndex: number; confirmations: number | null }
  | { ok: false; code: "NOT_MINED" | "REVERTED" | "NO_TRANSFER_LOG" | "MISMATCH" | "UNCONFIRMED"; detail: string; confirmations?: number };

interface EvmReceipt {
  status: string;
  blockNumber: string;
  logs: { address: string; topics: string[]; data: string; logIndex: string }[];
}

// One ERC-20 transfer, verified from its receipt. Expected values come
// from the database row the caller looked up, never from the request
// body: the caller passes the token, from, to, and exact raw amount it
// read from its own record. A receipt is waited for briefly first:
// a fresh transfer takes a few seconds to mine.
export async function verifyErc20Transfer(rpcUrl: string, p: VerifyParams): Promise<VerifyResult> {
  const token = p.token.toLowerCase();
  const from = p.expectedFrom.toLowerCase();
  const to = p.expectedTo.toLowerCase();
  const amount = BigInt(p.expectedAmountRaw);
  // Callers may pass the hash with or without the 0x prefix (the
  // publish route strips it). Normalize to 0x form first: the
  // regex below and the RPC both need the prefix, and a bare hash
  // used to fail here as NOT_MINED even for a mined transfer.
  const rawHash = p.txHash.trim().toLowerCase();
  const hash = rawHash.startsWith("0x") ? rawHash : `0x${rawHash}`;
  if (!/^0x[0-9a-f]{64}$/.test(hash)) {
    return { ok: false, code: "NOT_MINED", detail: "That does not look like a transaction hash." };
  }

  let receipt: EvmReceipt | null = null;
  for (let i = 0; i < 10; i += 1) {
    try {
      receipt = (await rpcCall(rpcUrl, "eth_getTransactionReceipt", [hash])) as EvmReceipt;
    } catch {
      return { ok: false, code: "NOT_MINED", detail: "The network did not answer. Try again in a moment." };
    }
    if (receipt) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (receipt === null) {
    return { ok: false, code: "NOT_MINED", detail: "No receipt yet: unknown hash or tx still pending." };
  }
  if (receipt.status !== "0x1") {
    return { ok: false, code: "REVERTED", detail: `Tx mined but reverted (status ${receipt.status}). Nothing it tried to do went through.` };
  }

  const transfers = (receipt.logs ?? [])
    .filter((l) => l.address.toLowerCase() === token && l.topics?.[0]?.toLowerCase() === TRANSFER_TOPIC)
    .map((l) => ({
      from: `0x${l.topics[1].slice(-40).toLowerCase()}`,
      to: `0x${l.topics[2].slice(-40).toLowerCase()}`,
      amountRaw: BigInt(l.data),
      logIndex: parseInt(l.logIndex, 16),
    }));
  if (transfers.length === 0) {
    return { ok: false, code: "NO_TRANSFER_LOG", detail: "Receipt has no Transfer event from the token contract." };
  }
  const match = transfers.find((t) => t.from === from && t.to === to && t.amountRaw === amount);
  if (!match) {
    const first = transfers[0];
    const wrong = [
      first.from !== from ? `from ${first.from} != ${from}` : null,
      first.to !== to ? `to ${first.to} != ${to}` : null,
      first.amountRaw !== amount ? `amount ${first.amountRaw} != ${amount}` : null,
    ]
      .filter(Boolean)
      .join("; ");
    return { ok: false, code: "MISMATCH", detail: `Transfer log does not match: ${wrong}.` };
  }

  const minConf = p.minConfirmations ?? DEFAULT_MIN_CONFIRMATIONS;
  let confirmations: number | null = null;
  if (minConf > 0) {
    let latest: bigint;
    try {
      latest = BigInt((await rpcCall(rpcUrl, "eth_blockNumber", [])) as string);
    } catch {
      return { ok: false, code: "UNCONFIRMED", detail: "The network did not answer the confirmation check. Try again in a moment." };
    }
    confirmations = Number(latest - BigInt(receipt.blockNumber) + BigInt(1));
    if (confirmations < minConf) {
      return { ok: false, code: "UNCONFIRMED", detail: `Only ${confirmations}/${minConf} confirmations so far. Wait a moment and try again.`, confirmations };
    }
  }
  return {
    ok: true,
    code: "VERIFIED",
    detail: `Verified: ${amount} raw units from ${from} to ${to} in block ${parseInt(receipt.blockNumber, 16)}.`,
    blockNumber: parseInt(receipt.blockNumber, 16),
    logIndex: match.logIndex,
    confirmations,
  };
}
