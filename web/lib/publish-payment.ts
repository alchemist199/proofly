// Client-side publish payment: moves the real money first, then the
// app posts the publish with the proof. Nothing here fakes a payment:
// every leg is a real wallet transaction the user approves, and the
// server re-checks every hash on-chain before the campaign goes live.
//
// Which legs run depends on the campaign:
//   - GNOT leg (one Adena Deposit call): the reward pool when the
//     reward token is GNOT, the platform fee when the fee method is
//     GNOT, and the gas budget. Sent = pool + fee + gas, in one call.
//   - EVM legs (MetaMask transfers to the platform wallet): the reward
//     pool when the reward token is USDC/USDT, and the $15 fee when
//     the fee method is STABLE. One transfer per leg.
// Mixed campaigns pay both legs (e.g. USDC pool + GNOT fee).
//
// TESTNET ONLY. A mainnet network is refused before anything is sent.

import { doRealmCall } from "./adena";
import { sendEvmPayment } from "./evm-pay";
import { DEFAULT_EVM_NETWORK_ID, type EvmNetworkId } from "./evm-networks";
import { buildDepositCall, toUgnot } from "./realm";

export interface PublishCampaignSummary {
  id: string;
  rewardToken: "GNOT" | "USDC" | "USDT" | "WHITELIST";
  rewardPoolGnot: number;
  platformFeeMethod: "GNOT" | "STABLE" | null;
  platformFeeUsd: number | null;
  platformFeeGnot: number | null;
  gasBudgetGnot: number;
  winnerCount: number;
  endDate: string;
}

export interface PublishProof {
  gnotTxHash?: string;
  evmDepositTxHash?: string;
  evmFeeTxHash?: string;
  evmChainId?: number;
  evmAddress?: string;
  evmFeeToken?: "USDC" | "USDT";
}

export interface PublishWallets {
  gnotAddress: string;
  evmAddress?: string | null;
  evmNetworkId?: EvmNetworkId;
}

// The GNOT fee is a flat 15 GNOT (1 GNOT counted as $1, no live
// price). The stored row value wins when present, so a draft saved
// under the old price model still pays what the form showed it.
async function feeGnotOrLive(stored: number | null): Promise<number> {
  if (stored !== null && Number.isFinite(stored) && stored > 0) return stored;
  return 15;
}

export async function payForPublish(
  campaign: PublishCampaignSummary,
  wallets: PublishWallets
): Promise<PublishProof> {
  const proof: PublishProof = {};
  const isWhitelist = campaign.rewardToken === "WHITELIST";
  const poolGnot = isWhitelist ? 0 : campaign.rewardPoolGnot;
  const feeMethod = campaign.platformFeeMethod ?? "GNOT";

  // ---- GNOT leg ----
  const poolUgnot = campaign.rewardToken === "GNOT" ? toUgnot(poolGnot) : 0;
  const feeUgnot =
    feeMethod === "GNOT" ? toUgnot(await feeGnotOrLive(campaign.platformFeeGnot)) : 0;
  const gasUgnot = toUgnot(campaign.gasBudgetGnot || 0);
  const gnotTotal = poolUgnot + feeUgnot + gasUgnot;
  if (gnotTotal > 0) {
    if (!wallets.gnotAddress) {
      throw new Error("Connect your Adena wallet first. The deposit is paid from it.");
    }
    const endUnix = Math.floor(new Date(campaign.endDate).getTime() / 1000);
    if (!Number.isFinite(endUnix) || endUnix <= 0) {
      throw new Error("The campaign end date is not valid.");
    }
    const msg = buildDepositCall(
      wallets.gnotAddress,
      campaign.id,
      poolUgnot,
      feeUgnot,
      gasUgnot,
      campaign.winnerCount,
      endUnix
    );
    const result = await doRealmCall(msg);
    if (!result.txHash) throw new Error("Adena sent the deposit but did not return its hash.");
    proof.gnotTxHash = result.txHash;
  }

  // ---- EVM legs ----
  const needsEvmPool = campaign.rewardToken === "USDC" || campaign.rewardToken === "USDT";
  const needsEvmFee = feeMethod === "STABLE";
  if (needsEvmPool || needsEvmFee) {
    const evmAddress = wallets.evmAddress ?? null;
    if (!evmAddress) {
      throw new Error("Connect your EVM wallet first. The pool and the fee are paid from it.");
    }
    const networkId = wallets.evmNetworkId ?? DEFAULT_EVM_NETWORK_ID;
    const feeToken: "USDC" | "USDT" = needsEvmPool
      ? (campaign.rewardToken as "USDC" | "USDT")
      : "USDC";
    if (needsEvmPool) {
      const paid = await sendEvmPayment(evmAddress, networkId, campaign.rewardToken as "USDC" | "USDT", poolGnot);
      proof.evmDepositTxHash = paid.txHash;
      proof.evmChainId = paid.chainId;
      proof.evmAddress = paid.from;
    }
    if (needsEvmFee) {
      const paid = await sendEvmPayment(evmAddress, networkId, feeToken, 15);
      proof.evmFeeTxHash = paid.txHash;
      proof.evmChainId = paid.chainId;
      proof.evmAddress = paid.from;
      proof.evmFeeToken = feeToken;
    }
  }

  if (!proof.gnotTxHash && !proof.evmDepositTxHash && !proof.evmFeeTxHash) {
    throw new Error("Nothing was paid. The campaign cannot go live without the deposit and the fee.");
  }
  return proof;
}
