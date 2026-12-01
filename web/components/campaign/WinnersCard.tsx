"use client";

// Winners section on the campaign detail page. Nothing here is faked:
// the draw status comes from the winners API (database), and the join
// state comes from the same join check the checklist uses. Until the
// draw happens, every proofer sees the waiting copy, never a win or a
// loss. A win only shows when the database says this wallet really won
// a campaign whose draw has happened.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Trophy } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import { getJoinedCampaignIds } from "@/components/campaign/JoinButton";
import { perWinnerText, winnersText, type SeedCampaign } from "@/lib/seed";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface WinnersInfo {
  winnersAnnounced: boolean;
  isWinner: boolean;
  joined: boolean;
}

export default function WinnersCard({
  campaign,
}: {
  campaign: SeedCampaign;
}) {
  const { address } = useWallet();
  const [info, setInfo] = useState<WinnersInfo | null>(null);

  const refresh = useCallback(async () => {
    // No database on this deployment: the draw has not happened, and
    // the join state is whatever this device saved.
    const fallback: WinnersInfo = {
      winnersAnnounced: false,
      isWinner: false,
      joined: getJoinedCampaignIds().includes(campaign.id),
    };
    if (!address) {
      setInfo({ ...fallback, joined: false });
      return;
    }
    try {
      const res = await fetch(
        `/api/campaigns/${encodeURIComponent(campaign.id)}/winners?wallet=${encodeURIComponent(address)}`
      );
      if (!res.ok) {
        setInfo(fallback);
        return;
      }
      const data = (await res.json()) as WinnersInfo;
      setInfo(data);
    } catch {
      setInfo(fallback);
    }
  }, [address, campaign.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onJoined = (e: Event) => {
      const detail = (e as CustomEvent<{ campaignId?: string }>).detail;
      if (!detail?.campaignId || detail.campaignId === campaign.id) void refresh();
    };
    window.addEventListener("questflow:joined", onJoined);
    return () => window.removeEventListener("questflow:joined", onJoined);
  }, [campaign.id, refresh]);

  const each = perWinnerText(campaign);
  const announced = info?.winnersAnnounced ?? false;
  const joined = info?.joined ?? false;
  const won = announced && (info?.isWinner ?? false);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Trophy className="size-5 text-orange-600" /> Winners
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm leading-relaxed">
        <p className="font-bold">
          {campaign.rewardToken === "WHITELIST"
            ? `${winnersText(campaign)} up for grabs`
            : `${campaign.rewardPoolGnot} ${campaign.rewardToken} for ${campaign.winnerCount} people`}
          {each ? ` · ${each}` : ""}
        </p>
        <p className="text-ink-soft">
          Winners have 14 days from the draw date to claim.
        </p>
        {!announced && (
          <>
            <p className="text-ink-soft">
              The draw happens when the campaign ends. Your result shows up here.
            </p>
            {!joined && (
              <p className="font-bold">Join to enter the raffle. Use the Join button on this page.</p>
            )}
            {joined && (
              <p className="font-bold text-orange-700">Waiting for the draw</p>
            )}
          </>
        )}
        {announced && won && (
          <>
            <p className="font-bold text-emerald-700">
              You won!{" "}
              {each != null
                ? `${each} is yours, claim it from the Reward Center.`
                : "A whitelist spot is yours, claim it from the Reward Center."}
            </p>
            <p>
              <Link href="/rewards" className="font-bold text-orange-700 hover:underline">
                Go to the Reward Center →
              </Link>
            </p>
          </>
        )}
        {announced && !won && joined && (
          <p className="text-ink-soft">Not this time. Better luck on the next one.</p>
        )}
        {announced && !won && !joined && (
          <p className="text-ink-soft">
            The draw is done. You did not join this one, join the next campaign to enter.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
