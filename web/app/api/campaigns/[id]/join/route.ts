// Join a campaign.
// GET  /api/campaigns/[id]/join?wallet=g1...   -> { joined, fee, gasless }
// POST /api/campaigns/[id]/join                { walletAddress, txHash } -> 201
// A join is one Participation row per wallet + campaign (unique
// constraint), plus the raffle entry fee paid on-chain: the proofer
// calls Join on the Proofly realm in Adena (1 GNOT, or 0 when 500+
// GNOT is staked), then posts the hash here. This route re-reads the
// tx from the Onyx RPC and checks it (successful Join MsgCall to the
// realm, this campaign, caller is the wallet, sent is 1 GNOT or 0)
// before recording anything. A hash for any other call is refused.
// Only ACTIVE campaigns take joins. Identity is the connected Adena
// address; the realm is the source of truth for the fee at tx time,
// the database stake mirror decides what the popup asks to send.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readWallet, getDbCampaign, getOrCreateHunter } from "@/lib/hunter";
import { getActiveStakeAmount, isFeeWaived, raffleFeeGnotFor } from "@/lib/stake";
import { checkRealmCall, normalizeGnoHash, waitForGnoTx } from "@/lib/gno-rpc";
import { JOIN_FEE_UGNOT, gaslessSpots } from "@/lib/realm";

function noDb() {
  return NextResponse.json(
    { error: "Not available on this preview." },
    { status: 503 }
  );
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  if (!db) return noDb();
  const wallet = readWallet(new URL(req.url).searchParams.get("wallet") ?? "");
  if (!wallet) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  try {
    const campaign = await getDbCampaign(db, id);
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    // The raffle fee that applies to this wallet: 0 when at least 500
    // GNOT is staked, otherwise 1 GNOT (see lib/stake.ts).
    const staked = await getActiveStakeAmount(db, wallet);
    const fee = { raffleFeeGnot: raffleFeeGnotFor(staked), feeWaived: isFeeWaived(staked) };
    const row = await db.campaign.findUnique({
      where: { id: campaign.id },
      select: { gasBudgetGnot: true },
    });
    const gasBudget = row ? Number(row.gasBudgetGnot) : 0;
    const spots = gaslessSpots(gasBudget);
    const joinedCount = await db.participation.count({ where: { campaignId: campaign.id } });
    const gasless = {
      gasBudgetGnot: gasBudget,
      gaslessSpots: spots,
      gaslessRemaining: Math.max(0, spots - joinedCount),
    };
    const user = await db.user.findUnique({ where: { walletAddress: wallet }, select: { id: true } });
    if (!user) return NextResponse.json({ joined: false, ...fee, ...gasless });
    const joinedRow = await db.participation.findUnique({
      where: { userId_campaignId: { userId: user.id, campaignId: campaign.id } },
    });
    return NextResponse.json({ joined: !!joinedRow, ...fee, ...gasless });
  } catch {
    return NextResponse.json({ error: "Failed to read join status." }, { status: 500 });
  }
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
    const campaign = await getDbCampaign(db, id);
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    if (campaign.status !== "ACTIVE") {
      return NextResponse.json(
        { error: `This campaign is ${campaign.status.toLowerCase()}. Join is closed.` },
        { status: 409 }
      );
    }
    // The raffle fee is 1 GNOT on every rail, GNOT or EVM (Galxe
    // model: the platform fee token is universal). EVM campaigns are
    // registered in the realm at publish, so their Join works the
    // same way: the proofer pays 1 GNOT through the realm.
    const txHash = normalizeGnoHash((body as Record<string, unknown> | null)?.txHash);
    if (!txHash) {
      return NextResponse.json(
        { error: "Pay the raffle fee in Adena first, then join. Nothing was paid yet." },
        { status: 400 }
      );
    }

    const user = await getOrCreateHunter(db, wallet);

    const existing = await db.participation.findUnique({
      where: { userId_campaignId: { userId: user.id, campaignId: campaign.id } },
    });
    if (existing) {
      return NextResponse.json(
        { error: "Already joined this campaign.", alreadyJoined: true },
        { status: 409 }
      );
    }

    // One fee payment funds one entry: a hash already recorded on
    // another entry cannot join a second campaign.
    const reused = await db.raffleEntry.findUnique({
      where: { feeTxHash: txHash },
      select: { id: true, campaignId: true },
    });
    if (reused && reused.campaignId !== campaign.id) {
      return NextResponse.json(
        { error: "That fee payment already funded another raffle entry." },
        { status: 409 }
      );
    }

    const staked = await getActiveStakeAmount(db, wallet);
    const feeWaived = isFeeWaived(staked);
    const tx = await waitForGnoTx(txHash);
    if (!tx.ok) {
      return NextResponse.json({ error: tx.error ?? "That fee payment could not be checked on-chain." }, { status: 409 });
    }
    const check = checkRealmCall(tx, {
      func: "Join",
      campaignId: campaign.id,
      caller: wallet,
      sentUgnot: feeWaived ? 0 : JOIN_FEE_UGNOT,
    });
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 409 });

    try {
      await db.$transaction(async (t) => {
        await t.participation.create({ data: { userId: user.id, campaignId: campaign.id } });
        await t.raffleEntry.upsert({
          where: { userId_campaignId: { userId: user.id, campaignId: campaign.id } },
          update: { feeGnot: feeWaived ? 0 : 1, feeTxHash: txHash },
          create: {
            userId: user.id,
            campaignId: campaign.id,
            feeGnot: feeWaived ? 0 : 1,
            feeTxHash: txHash,
          },
        });
      });
    } catch (e) {
      // Unique constraint won the race: another join landed first.
      if (String((e as { code?: string })?.code) === "P2002") {
        return NextResponse.json(
          { error: "Already joined this campaign.", alreadyJoined: true },
          { status: 409 }
        );
      }
      throw e;
    }

    return NextResponse.json(
      {
        joined: true,
        campaignId: id,
        raffleFeeGnot: raffleFeeGnotFor(staked),
        feeWaived,
        feeTxHash: txHash,
      },
      { status: 201 }
    );
  } catch (e) {
    return NextResponse.json({ error: "Failed to join.", details: [String(e)] }, { status: 500 });
  }
}
