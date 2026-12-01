// Solana wallet (Phantom) via the injected provider. Same idea as the
// EVM bind: connect returns the address, signMessage proves control of it.

declare global {
  interface Window {
    solana?: {
      isPhantom?: boolean;
      connect: () => Promise<{ publicKey: { toString: () => string } }>;
      signMessage: (msg: Uint8Array, encoding: string) => Promise<{ signature: Uint8Array }>;
    };
  }
}

export function isSolanaInstalled(): boolean {
  return typeof window !== "undefined" && Boolean(window.solana?.isPhantom);
}

export function solanaBindMessage(publicKey: string, gnot: string): string {
  return `Proofly bind: link Solana wallet ${publicKey} to GNOT account ${gnot}.`;
}

export async function connectSolanaWallet(): Promise<string> {
  const res = await window.solana!.connect();
  return res.publicKey.toString();
}

export async function signSolanaBind(
  publicKey: string,
  gnot: string
): Promise<{ message: string; signature: string }> {
  const message = solanaBindMessage(publicKey, gnot);
  const { signature } = await window.solana!.signMessage(new TextEncoder().encode(message), "utf8");
  const b64 = btoa(String.fromCharCode(...signature));
  return { message, signature: b64 };
}
