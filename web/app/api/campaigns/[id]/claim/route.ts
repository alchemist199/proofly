// Claim a raffle win (Reward Center).
// POST /api/campaigns/[id]/claim  { walletAddress, txHash?, evmAddress?, evmChainId? } -> 201
// Rules, all checked here, never in the UI alone:
// - the draw must have happened (winnersAnnounced) with a recorded
//   draw date (drawnAt); without a date the 14-day window cannot be
//   computed, so the claim is refused, not guessed.
// - this wallet must hold a winning raffle entry for the campaign.
// - one claim per wallet + campaign; a second claim returns 409.
// - the win expires 14 days after the draw. Past the deadline the
//   claim returns 410 and the reward goes back to Proofly.
// How the claim is paid depends on the reward token:
// - GNOT: the winner calls Claim on the realm in Adena first, then
//   posts the hash here. The tx is re-read from the Onyx RPC and
//   checked (successful Claim MsgCall, this campaign, caller is the
//   winner) before the claim turns PAID with the real hash.
// - USDC/USDT: the pool sits in the platform wallet, so the winner
//   cannot pull it. The claim is recorded PENDING with a payout
//   instruction (winner's bound EVM address, amount, token, network).
//   The platform sends it, and anyone can post the payout hash to
//   POST claim/verify: the transfer is verified on-chain and only then
//   does the claim turn PAID. A claim never says paid for a payout
//   that did not move.
// - WHITELIST: no money moves. The claim is a record (PAID, no hash)
//   and the copy says the whitelist spot is granted, never a payment.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { CLAIM_WINDOW_DAYS, claimDeadlineIso } from "@/lib/seed";
import { readWallet, toDbCampaignId } from "@/lib/hunter";
import { checkRealmCall, normalizeGnoHash, waitForGnoTx } from "@/lib/gno-rpc";
import { isTestnetChainId } from "@/lib/evm-verify";

function noDb() {
  return NextResponse.json({ error: "Not available on this preview." }, { status: 503 });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  if (!db) return noDb();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const wallet = readWallet((body as Record<string, unknown> | null)?.walletAddress);
  if (!wallet) {
    return NextResponse.json(
      { error: "walletAddress must be a valid Gno address (g1...)." },
      { status: 400 }
    );
  }
  try {
    const campaign = await db.campaign.findUnique({
      where: { id: toDbCampaignId(id) },
      select: {
        id: true,
        title: true,
        rewardPoolGnot: true,
        rewardToken: true,
        winnerCount: true,
        winnersAnnounced: true,
        drawnAt: true,
        evmChainId: true,
      },
    });
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    if (!campaign.winnersAnnounced || !campaign.drawnAt) {
      return NextResponse.json(
        { error: "The draw has not happened yet, or its date was not recorded." },
        { status: 409 }
      );
    }
    const deadline = claimDeadlineIso(campaign.drawnAt.toISOString());
    if (!deadline) {
      return NextResponse.json({ error: "The draw date was not recorded." }, { status: 409 });
    }
    if (Date.now() > new Date(deadline).getTime()) {
      return NextResponse.json(
        {
          error: `This reward expired on ${deadline.slice(0, 10)}. Winners have ${CLAIM_WINDOW_DAYS} days to claim; unclaimed rewards go back to Proofly.`,
          expired: true,
          claimBefore: deadline,
        },
        { status: 410 }
      );
    }
    const user = await db.user.findUnique({ where: { walletAddress: wallet }, select: { id: true } });
    if (!user) {
      return NextResponse.json({ error: "You did not join this campaign." }, { status: 403 });
    }
    const entry = await db.raffleEntry.findUnique({
      where: { userId_campaignId: { userId: user.id, campaignId: campaign.id } },
      select: { isWinner: true },
    });
    if (!entry?.isWinner) {
      return NextResponse.json({ error: "This wallet did not win this campaign." }, { status: 403 });
    }
    const existing = await db.claim.findFirst({
      where: { userId: user.id, campaignId: campaign.id },
      select: { id: true, status: true },
    });
    if (existing) {
      return NextResponse.json(
        { error: "You already claimed this reward.", claimId: existing.id, status: existing.status },
        { status: 409 }
      );
    }
    const amount =
      campaign.rewardToken === "WHITELIST" || campaign.winnerCount <= 0
        ? 0
        : campaign.rewardPoolGnot.toNumber() / campaign.winnerCount;

    // WHITELIST: no money moves. The claim is the record itself.
    if (campaign.rewardToken === "WHITELIST") {
      const claim = await db.claim.create({
        data: {
          userId: user.id,
          campaignId: campaign.id,
          rewardAmountGnot: 0,
          status: "PAID",
        },
        select: { id: true, status: true, createdAt: true },
      });
      return NextResponse.json(
        {
          claimId: claim.id,
          status: claim.status,
          claimBefore: deadline,
          message: "Your whitelist spot is granted. No payment is involved.",
        },
        { status: 201 }
      );
    }

    // GNOT: the winner claims on-chain first, then posts the hash.
    if (campaign.rewardToken === "GNOT") {
      const txHash = normalizeGnoHash((body as Record<string, unknown> | null)?.txHash);
      if (!txHash) {
        return NextResponse.json(
          { error: "Claim the reward in Adena first, then send its transaction hash here." },
          { status: 400 }
        );
      }
      const reused = await db.claim.findUnique({
        where: { transactionHash: txHash },
        select: { id: true },
      });
      if (reused) {
        return NextResponse.json(
          { error: "That claim transaction was already used for another claim." },
          { status: 409 }
        );
      }
      const tx = await waitForGnoTx(txHash);
      if (!tx.ok) {
        return NextResponse.json({ error: tx.error ?? "That claim could not be checked on-chain." }, { status: 409 });
      }
      const check = checkRealmCall(tx, {
        func: "Claim",
        campaignId: campaign.id,
        caller: wallet,
        sentUgnot: 0,
      });
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 409 });
      const claim = await db.claim.create({
        data: {
          userId: user.id,
          campaignId: campaign.id,
          rewardAmountGnot: amount,
          status: "PAID",
          transactionHash: txHash,
        },
        select: { id: true, status: true, createdAt: true, transactionHash: true },
      });
      return NextResponse.json(
        {
          claimId: claim.id,
          status: claim.status,
          claimBefore: deadline,
          transactionHash: claim.transactionHash,
          message: "Paid on-chain. The reward is in your wallet.",
        },
        { status: 201 }
      );
    }

    // USDC/USDT: record the payout instruction. The platform sends it;
    // the claim turns PAID only once the transfer is verified on-chain
    // (POST claim/verify).
    const evmAddressRaw = (body as Record<string, unknown> | null)?.evmAddress;
    const evmAddress =
      typeof evmAddressRaw === "string" && /^0x[0-9a-fA-F]{40}$/.test(evmAddressRaw)
        ? evmAddressRaw.toLowerCase()
        : null;
    if (!evmAddress) {
      return NextResponse.json(
        { error: "Bind your EVM wallet in Settings first, so the payout has an address to go to." },
        { status: 400 }
      );
    }
    // Campaigns published before real payments shipped have no network
    // stored; the winner's network is accepted then, testnet only.
    let chainId = campaign.evmChainId;
    if (chainId === null || chainId === undefined) {
      const bodyChain = (body as Record<string, unknown> | null)?.evmChainId;
      chainId =
        typeof bodyChain === "number" && isTestnetChainId(bodyChain) ? bodyChain : null;
      if (chainId === null) {
        return NextResponse.json(
          { error: "This campaign has no payout network recorded. Pick Base Sepolia or Ethereum Sepolia and try again." },
          { status: 400 }
        );
      }
    }
    const claim = await db.claim.create({
      data: {
        userId: user.id,
        campaignId: campaign.id,
        rewardAmountGnot: amount,
        status: "PENDING",
        payoutEvmAddress: evmAddress,
        payoutToken: campaign.rewardToken,
        payoutChainId: chainId,
      },
      select: { id: true, status: true, createdAt: true },
    });
    return NextResponse.json(
      {
        claimId: claim.id,
        status: claim.status,
        claimBefore: deadline,
        payout: {
          to: evmAddress,
          amount,
          token: campaign.rewardToken,
          chainId,
        },
        message: `The platform sends ${amount} ${campaign.rewardToken} to ${evmAddress}. This shows as paid once the transfer lands on-chain.`,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: "Failed to record the claim." }, { status: 500 });
  }
}
