// Client-side EVM payments (MetaMask and friends).
// Sends a real ERC-20 transfer with eth_sendTransaction: the wallet
// shows its own approval screen, and nothing moves until the user
// approves it there. The hash returned is the real on-chain hash;
// the app then waits for the receipt before telling the server.
//
// TESTNET ONLY. A mainnet network is refused before anything is sent.

import { getEvmNetwork, type EvmNetworkId } from "./evm-networks";
import { isEvmInstalled, switchEvmChain } from "./evm";
import { PLATFORM_EVM_ADDRESS } from "./realm";
import { toBaseUnits } from "./evm-verify";

export const TRANSFER_SELECTOR = "0xa9059cbb";

function pad32(hex: string): string {
  return hex.replace(/^0x/, "").padStart(64, "0");
}

export function erc20TransferData(to: string, amountBaseUnits: bigint): string {
  return TRANSFER_SELECTOR + pad32(to) + pad32(`0x${amountBaseUnits.toString(16)}`);
}

async function evmRpc(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error("The network did not answer.");
  const data = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (data.error) throw new Error(data.error.message ?? "Network read failed.");
  return data.result;
}

// Wait until the transfer is mined (receipt present), or give up with
// a plain message. The server re-checks the receipt itself.
export async function waitForEvmReceipt(
  rpcUrl: string,
  txHash: string,
  timeoutMs = 120000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let receipt: unknown = null;
    try {
      receipt = await evmRpc(rpcUrl, "eth_getTransactionReceipt", [txHash]);
    } catch {
      // Keep waiting: a read failure is not a failed transfer.
    }
    if (receipt) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

export interface EvmPayment {
  txHash: string;
  from: string;
  chainId: number;
}

// One ERC-20 transfer to the platform wallet. The wallet must already
// be connected and on the right network; if it is not, this asks it to
// switch first. Throws a plain-words error when the user cancels or
// the wallet cannot send.
export async function sendEvmPayment(
  from: string,
  networkId: EvmNetworkId,
  tokenSymbol: "USDC" | "USDT",
  amount: number
): Promise<EvmPayment> {
  if (!isEvmInstalled()) {
    throw new Error("No EVM wallet found in this browser. Install MetaMask first, then connect.");
  }
  const network = getEvmNetwork(networkId);
  if (!network.testnet) {
    throw new Error("Payments only run on testnets. Mainnet is never used here.");
  }
  const token = network.tokens.find((t) => t.symbol === tokenSymbol);
  if (!token) {
    throw new Error(`${tokenSymbol} has no contract on ${network.label}. Pick USDC, or switch network.`);
  }
  const baseUnits = toBaseUnits(amount, token.decimals);
  if (baseUnits === null) {
    throw new Error("That amount cannot be sent exactly. Use at most 6 decimals.");
  }
  const switched = await switchEvmChain(network);
  if (!switched) {
    throw new Error(`Switch your wallet to ${network.label} first, then try again.`);
  }
  let txHash: string;
  try {
    txHash = (await window.ethereum!.request({
      method: "eth_sendTransaction",
      params: [
        {
          from,
          to: token.address,
          value: "0x0",
          data: erc20TransferData(PLATFORM_EVM_ADDRESS, baseUnits),
        },
      ],
    })) as string;
  } catch (e) {
    const msg = String((e as { message?: string })?.message ?? e);
    if (/user rejected|user denied|rejected/i.test(msg)) {
      throw new Error("You cancelled that in your wallet. Nothing was sent.");
    }
    throw new Error("Your wallet could not send that transfer. Try again.");
  }
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new Error("Your wallet did not return a transaction hash. Check your wallet, then try again.");
  }
  const mined = await waitForEvmReceipt(network.rpcUrl, txHash);
  if (!mined) {
    throw new Error("The transfer was sent but is not confirmed yet. Wait a moment, then try publishing again with the same wallet.");
  }
  return { txHash, from, chainId: network.chainId };
}
