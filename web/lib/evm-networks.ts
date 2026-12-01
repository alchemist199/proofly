// EVM networks for the creator form: which chain the creator pays
// on, and which stablecoin contracts live there. All contract
// addresses were verified on-chain 2026-12-01 (eth_getCode +
// symbol() + decimals() against the public RPC of each network, and
// cross-checked against Circle's published USDC list):
//   Base USDC   0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 (6 dec)
//   Base USDT   0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2 (6 dec)
//   Base Sepolia USDC 0x036CbD53842c5426634e7929541eC2318f3dCF7e (6 dec)
//   Eth Sepolia USDC  0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 (6 dec)
// USDT has NO official Tether contract on either testnet, so on
// testnets the only stablecoin is USDC. Never trust a token by its
// name or ticker alone; a lookalike contract with the same symbol
// is a classic way to lose funds.
// Balances are read-only eth_call / eth_getBalance calls against a
// public RPC. No transaction is ever sent from here.

export type EvmNetworkId = "base" | "base-sepolia" | "eth-sepolia";

export interface EvmTokenInfo {
  symbol: "USDC" | "USDT";
  address: string;
  decimals: number;
}

export interface EvmNetwork {
  id: EvmNetworkId;
  label: string;
  testnet: boolean;
  chainId: number;
  chainHex: string;
  rpcUrl: string;
  explorer: string;
  nativeSymbol: string;
  tokens: EvmTokenInfo[];
}

export const EVM_NETWORKS: EvmNetwork[] = [
  {
    id: "base",
    label: "Base",
    testnet: false,
    chainId: 8453,
    chainHex: "0x2105",
    rpcUrl: "https://mainnet.base.org",
    explorer: "https://basescan.org",
    nativeSymbol: "ETH",
    tokens: [
      {
        symbol: "USDC",
        address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        decimals: 6,
      },
      {
        symbol: "USDT",
        address: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2",
        decimals: 6,
      },
    ],
  },
  {
    id: "base-sepolia",
    label: "Base Sepolia",
    testnet: true,
    chainId: 84532,
    chainHex: "0x14a34",
    rpcUrl: "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    nativeSymbol: "ETH",
    tokens: [
      {
        symbol: "USDC",
        address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        decimals: 6,
      },
    ],
  },
  {
    id: "eth-sepolia",
    label: "Ethereum Sepolia",
    testnet: true,
    chainId: 11155111,
    chainHex: "0xaa36a7",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    nativeSymbol: "ETH",
    tokens: [
      {
        symbol: "USDC",
        address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
        decimals: 6,
      },
    ],
  },
];

// The app is still in testing, so the creator form opens on Base
// Sepolia, not on mainnet.
export const DEFAULT_EVM_NETWORK_ID: EvmNetworkId = "base-sepolia";

export function getEvmNetwork(id: EvmNetworkId): EvmNetwork {
  return EVM_NETWORKS.find((n) => n.id === id) ?? EVM_NETWORKS[1];
}

async function rpcCall(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (data.error) throw new Error(data.error.message ?? "RPC error");
  return data.result;
}

// ERC-20 balanceOf(wallet). Returns the human amount (decimals
// applied), or null when the read fails. Never throws.
export async function fetchErc20Balance(
  rpcUrl: string,
  token: EvmTokenInfo,
  wallet: string
): Promise<number | null> {
  try {
    const data = "0x70a08231" + wallet.slice(2).toLowerCase().padStart(64, "0");
    const result = (await rpcCall(rpcUrl, "eth_call", [
      { to: token.address, data },
      "latest",
    ])) as string;
    if (typeof result !== "string" || !/^0x[0-9a-fA-F]+$/.test(result)) return null;
    const raw = BigInt(result);
    return Number(raw) / 10 ** token.decimals;
  } catch {
    return null;
  }
}

// Native coin balance (ETH on all three networks). Null on failure.
export async function fetchNativeBalance(rpcUrl: string, wallet: string): Promise<number | null> {
  try {
    const result = (await rpcCall(rpcUrl, "eth_getBalance", [wallet, "latest"])) as string;
    if (typeof result !== "string" || !/^0x[0-9a-fA-F]+$/.test(result)) return null;
    return Number(BigInt(result)) / 1e18;
  } catch {
    return null;
  }
}
