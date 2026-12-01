// Run the raffle draw (creator only).
// POST /api/campaigns/[id]/draw  { walletAddress, txHash } -> 200 { winners }
// The draw itself happens on-chain: the creator calls Draw on the
// Proofly realm in Adena, then posts the hash here. This route verifies
// the tx (successful Draw MsgCall to the realm, this campaign, caller
// is the creator), reads the winners back from the chain, and only then
// records them: winnersAnnounced, drawnAt, and RaffleEntry.isWinner.
// If the winners cannot be read from the chain, the database is left
// untouched and the creator can post the same hash again to retry the
// read (the draw already happened, it is not run twice).
// The draw is NOT provably random: the realm seeds it from the block
// height and time, and the UI must never claim otherwise.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readWallet, toDbCampaignId } from "@/lib/hunter";
import { checkRealmCall, parseWinners, readRealmWinners, readWinnersFromTx, normalizeGnoHash, waitForGnoTx } from "@/lib/gno-rpc";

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
    return NextResponse.json({ error: "walletAddress must be a valid Gno address (g1...)." }, { status: 400 });
  }
  const txHash = normalizeGnoHash((body as Record<string, unknown> | null)?.txHash);
  if (!txHash) {
    return NextResponse.json(
      { error: "Run the draw in Adena first, then send its transaction hash here." },
      { status: 400 }
    );
  }
  try {
    const campaign = await db.campaign.findUnique({
      where: { id: toDbCampaignId(id) },
      select: {
        id: true,
        title: true,
        status: true,
        endDate: true,
        winnerCount: true,
        winnersAnnounced: true,
        drawnAt: true,
        creator: { select: { walletAddress: true } },
      },
    });
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    if (campaign.creator.walletAddress !== wallet) {
      return NextResponse.json({ error: "Only the creator of this quest can run the draw." }, { status: 403 });
    }
    if (campaign.status !== "ACTIVE") {
      return NextResponse.json(
        { error: `Only a live campaign can be drawn (this campaign is ${campaign.status.toLowerCase()}).` },
        { status: 409 }
      );
    }
    if (campaign.winnersAnnounced) {
      return NextResponse.json({ error: "The draw already happened for this campaign." }, { status: 409 });
    }
    if (campaign.endDate.getTime() > Date.now()) {
      return NextResponse.json({ error: "The draw opens once the campaign ends." }, { status: 409 });
    }

    const tx = await waitForGnoTx(txHash);
    if (!tx.ok) {
      return NextResponse.json({ error: tx.error ?? "That draw could not be checked on-chain." }, { status: 409 });
    }
    const check = checkRealmCall(tx, {
      func: "Draw",
      campaignId: campaign.id,
      caller: campaign.creator.walletAddress,
    });
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 409 });

    // Winners, in order: the draw tx result, then the realm's winner
    // list, then the full realm Render. All three read the same chain
    // state; the first one that yields real addresses wins.
    let winners: string[] = await readWinnersFromTx(txHash, campaign.winnerCount);
    if (winners.length === 0) {
      const rendered = await readRealmWinners(campaign.id);
      if (rendered) winners = parseWinners(rendered, campaign.winnerCount);
    }
    if (winners.length === 0) {
      return NextResponse.json(
        {
          error:
            "The draw went through on-chain, but the winners could not be read back yet. Nothing was recorded. Try again in a moment with the same transaction.",
        },
        { status: 502 }
      );
    }

    const users = await db.user.findMany({
      where: { walletAddress: { in: winners } },
      select: { id: true, walletAddress: true },
    });
    const userIds = new Set(users.map((u) => u.id));
    const entries = await db.raffleEntry.findMany({
      where: { campaignId: campaign.id, userId: { in: [...userIds] } },
      select: { id: true, userId: true },
    });
    if (entries.length === 0) {
      return NextResponse.json(
        {
          error:
            "The draw went through on-chain, but none of the winners match a raffle entry here. Nothing was recorded.",
        },
        { status: 502 }
      );
    }

    const now = new Date();
    await db.$transaction(async (t) => {
      await t.campaign.update({
        where: { id: campaign.id },
        data: { winnersAnnounced: true, drawnAt: now },
      });
      await t.raffleEntry.updateMany({
        where: { id: { in: entries.map((e) => e.id) } },
        data: { isWinner: true },
      });
      await t.auditLog.create({
        data: {
          actorId: null,
          action: "campaign.draw",
          entityType: "Campaign",
          entityId: campaign.id,
          metadata: {
            title: campaign.title,
            txHash,
            winners: winners,
            matchedEntries: entries.length,
          },
        },
      });
    });

    return NextResponse.json({
      winners,
      matchedEntries: entries.length,
      drawnAt: now.toISOString(),
      note:
        winners.length > entries.length
          ? "Some winners had no raffle entry here, so only the matching entries were marked."
          : undefined,
    });
  } catch (e) {
    return NextResponse.json({ error: "Failed to record the draw.", details: [String(e)] }, { status: 500 });
  }
}
