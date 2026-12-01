// Win status for one campaign (winner count feature).
// GET /api/campaigns/[id]/winners?wallet=g1...
// Returns whether the draw has happened and whether this wallet won.
// Nothing is invented here: winnersAnnounced and isWinner come straight
// from the database. No draw yet means announced false and isWinner
// false, whatever the wallet. No database on this deployment -> 503,
// and the UI falls back to the honest "draw not done yet" copy.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { toDbCampaignId } from "@/lib/hunter";
import { isGnoAddress } from "@/lib/validation";

function noDb() {
  return NextResponse.json(
    { error: "Not available on this preview." },
    { status: 503 }
  );
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  if (!db) return noDb();
  const { id } = await params;
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (wallet && !isGnoAddress(wallet)) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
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
        status: true,
      },
    });
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });

    let joined = false;
    let isWinner = false;
    if (wallet) {
      // Read-only check: never create a user row from a GET.
      const user = await db.user.findUnique({
        where: { walletAddress: wallet },
        select: { id: true },
      });
      if (user) {
        const [participation, entry] = await Promise.all([
          db.participation.findUnique({
            where: { userId_campaignId: { userId: user.id, campaignId: campaign.id } },
            select: { id: true },
          }),
          db.raffleEntry.findUnique({
            where: { userId_campaignId: { userId: user.id, campaignId: campaign.id } },
            select: { isWinner: true },
          }),
        ]);
        joined = !!participation;
        // A win only counts once the draw has happened.
        isWinner = campaign.winnersAnnounced && !!entry?.isWinner;
      }
    }

    return NextResponse.json({
      campaignId: id,
      title: campaign.title,
      rewardPoolGnot: campaign.rewardPoolGnot.toNumber(),
      rewardToken: campaign.rewardToken,
      winnerCount: campaign.winnerCount,
      winnersAnnounced: campaign.winnersAnnounced,
      drawnAt: campaign.drawnAt ? campaign.drawnAt.toISOString() : null,
      status: campaign.status,
      joined,
      isWinner,
    });
  } catch {
    // Database unreachable on this deployment (Vercel has no Postgres):
    // same honest 503 the other routes return, no internals leaked.
    return noDb();
  }
}
