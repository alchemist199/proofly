// Bound accounts live on this device for now (localStorage, keyed by the
// primary GNOT address). Server-side binding records land with signed auth.

export interface BoundWallet {
  address: string;
  signature: string;
  message: string;
  boundAt: string;
}

export interface BoundText {
  value: string;
  verified: false;
  savedAt: string;
}

export interface Bindings {
  evm?: BoundWallet;
  solana?: BoundWallet;
  email?: BoundText;
  twitter?: BoundText;
  discord?: BoundText;
  telegram?: BoundText;
}

const PREFIX = "questflow-bindings:";

export const BIND_KEYS = ["evm", "solana", "email", "twitter", "discord", "telegram"] as const;
export type BindKey = (typeof BIND_KEYS)[number];

export function loadBindings(gnot: string): Bindings {
  try {
    const raw = localStorage.getItem(PREFIX + gnot);
    return raw ? (JSON.parse(raw) as Bindings) : {};
  } catch {
    return {};
  }
}

export function saveBindings(gnot: string, b: Bindings): void {
  localStorage.setItem(PREFIX + gnot, JSON.stringify(b));
}

export function countBindings(b: Bindings): number {
  return BIND_KEYS.filter((k) => b[k]).length;
}
