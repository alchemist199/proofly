// EVM wallet (MetaMask and friends) via the injected provider. No new
// dependency: plain window.ethereum calls. Connecting returns the address
// the wallet controls, and personal_sign proves it: the signature only
// exists if the owner of that address approved it.

declare global {
  interface Window {
    ethereum?: {
      request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
    };
  }
}

export function isEvmInstalled(): boolean {
  return typeof window !== "undefined" && typeof window.ethereum !== "undefined";
}

export function evmBindMessage(walletAddress: string, gnot: string): string {
  return `Proofly bind: link EVM wallet ${walletAddress} to GNOT account ${gnot}.`;
}

export async function connectEvmWallet(): Promise<string> {
  const res = (await window.ethereum!.request({ method: "eth_requestAccounts" })) as string[];
  if (!res || res.length === 0) throw new Error("No account was returned by the wallet.");
  return res[0];
}

export function shortEvmAddress(address: string): string {
  if (address.length < 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export async function signEvmBind(
  address: string,
  gnot: string
): Promise<{ message: string; signature: string }> {
  const message = evmBindMessage(address, gnot);
  const signature = (await window.ethereum!.request({
    method: "personal_sign",
    params: [message, address],
  })) as string;
  return { message, signature };
}

// Ask the wallet to switch to the given chain, adding it first when
// the wallet does not know it yet. Returns true when the wallet is
// on the chain afterwards, false when the user says no or the wallet
// cannot switch. Never throws: the caller shows a plain note.
export async function switchEvmChain(network: {
  chainHex: string;
  label: string;
  rpcUrl: string;
  explorer: string;
}): Promise<boolean> {
  if (!isEvmInstalled()) return false;
  try {
    await window.ethereum!.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: network.chainHex }],
    });
    return true;
  } catch (e) {
    const err = e as { code?: number };
    // 4902: the chain is not in the wallet yet, add it, then switch.
    if (err?.code === 4902) {
      try {
        await window.ethereum!.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: network.chainHex,
              chainName: network.label,
              nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
              rpcUrls: [network.rpcUrl],
              blockExplorerUrls: [network.explorer],
            },
          ],
        });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}
