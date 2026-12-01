// Campaign detail (Phase 3): the campaign can come from Postgres
// (creator-made) or from the seed module. getPublicCampaign never
// throws; on Vercel (no DATABASE_URL) it reads the seed module only.
// Seed ids are prerendered via generateStaticParams; DB campaigns render
// on demand at request time inside the Suspense boundary.
// The quest checklist is a client component: joined proofers submit
// evidence per quest, and the status comes from the submissions API.

import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CalendarDays, Clock3, Ticket, Users } from "lucide-react";
import { getPublicCampaign } from "@/lib/campaigns";
import { SEED_CAMPAIGNS, perWinnerAmount, rewardLogo, shortAddr } from "@/lib/seed";
import QuestChecklist from "@/components/campaign/QuestChecklist";
import WinnersCard from "@/components/campaign/WinnersCard";
import ParticipantsCard from "@/components/campaign/ParticipantsCard";
import TopNav from "@/components/layout/TopNav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function generateStaticParams() {
  return SEED_CAMPAIGNS.map((c) => ({ id: c.id }));
}

async function CampaignDetail({ id }: { id: string }) {
  await connection();
  const campaign = await getPublicCampaign(id);
  if (!campaign) notFound();

  return (
    <div>
      <TopNav title={campaign.title} subtitle={`${campaign.projectName} · ${campaign.category}`} />
      <Link href="/explore" className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-orange-700 hover:underline">
        <ArrowLeft className="size-4" /> Back to Quests
      </Link>

      <div className="mt-4 grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {campaign.projectBannerUrl ? (
            <div className="relative">
              <img
                src={campaign.projectBannerUrl}
                alt={`${campaign.projectName} banner`}
                className="aspect-video w-full rounded-xl border-2 border-ink object-cover shadow-[6px_6px_0_#111111]"
                style={{ objectPosition: campaign.projectBannerPosition ?? "50% 50%" }}
              />
              <span className="absolute right-2 top-2 rounded bg-white px-2 py-0.5 text-xs font-bold">
                {campaign.participants} proofers
              </span>
              <span className="absolute bottom-2 left-2 rounded bg-white px-2 py-0.5 text-xs font-bold uppercase tracking-wide">
                {campaign.category}
              </span>
              {campaign.projectLogo ? (
                <img
                  src={campaign.projectLogo}
                  alt={`${campaign.projectName} logo`}
                  className="absolute bottom-2 right-2 size-12 rounded-lg border-2 border-ink bg-white object-cover"
                />
              ) : null}
            </div>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>About this campaign</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="leading-relaxed text-ink-soft">{campaign.description}</p>
              <div>
                <p className="text-sm font-bold">Project</p>
                <p className="font-display text-xl uppercase tracking-wide">{campaign.projectName}</p>
                <p className="mt-1 text-sm text-ink-soft">{campaign.projectDescription}</p>
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CalendarDays className="size-4" /> {campaign.startDate} → {campaign.endDate}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Users className="size-4" /> {campaign.participants} proofers
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Clock3 className="size-4" /> Status: {campaign.status}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {campaign.source === "db"
                    ? `Made by ${campaign.creatorName ?? shortAddr(campaign.creatorWallet)}`
                    : "Example campaign"}
                </span>
              </div>
              <p className="text-xs text-ink-soft">
                Creator wallet: <span className="font-mono font-bold text-ink">{shortAddr(campaign.creatorWallet)}</span>
              </p>
            </CardContent>
          </Card>

          <QuestChecklist campaign={campaign} />
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Reward &amp; raffle</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="flex justify-between text-sm font-bold">
                <span className="inline-flex items-center gap-1.5">
                  {campaign.rewardToken === "WHITELIST" ? (
                    <Ticket className="size-4" />
                  ) : (
                    <img
                      src={rewardLogo(campaign.rewardToken) ?? ""}
                      alt={campaign.rewardToken}
                      className="size-4"
                    />
                  )}{" "}
                  {campaign.rewardToken === "WHITELIST" ? "Reward" : "Reward pool"}
                </span>
                <span>
                  {campaign.rewardToken === "WHITELIST"
                    ? "Whitelist"
                    : `${campaign.rewardPoolGnot} ${campaign.rewardToken}`}
                </span>
              </p>
              <p className="flex justify-between text-sm font-bold">
                <span>Winners</span>
                <span>
                  {campaign.rewardToken === "WHITELIST"
                    ? `${campaign.winnerCount} spots`
                    : campaign.winnerCount}
                </span>
              </p>
              {perWinnerAmount(campaign) && (
                <p className="flex justify-between text-sm font-bold">
                  <span>Each winner gets</span>
                  <span>{perWinnerAmount(campaign)}</span>
                </p>
              )}
              <p className="border-t-2 border-dashed border-ink/20 pt-3 text-xs leading-relaxed text-ink-soft">
                After your quests are verified, you enter the draw. The prize
                is fixed and funded by the creator upfront. The draw
                happens on-chain at campaign end and{" "}
                {campaign.rewardToken === "WHITELIST"
                  ? "the winners get a whitelist spot."
                  : "the winners share the prize."}{" "}
                Rewards are raffle-based, never guaranteed per quest. XP is separate and is never a
                withdrawable token.
              </p>
              {campaign.gasBudgetGnot > 0 && (
                <p className="text-xs leading-relaxed text-ink-soft">
                  Gas sponsored by the creator while the budget lasts ({campaign.gasBudgetGnot} GNOT).
                </p>
              )}
            </CardContent>
          </Card>

          <WinnersCard campaign={campaign} />

          <ParticipantsCard campaignId={campaign.id} total={campaign.participants} />
        </div>
      </div>
    </div>
  );
}

export default async function CampaignDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense
      fallback={
        <div className="mt-6 rounded-xl border-2 border-dashed border-ink bg-white p-10 text-center shadow-[6px_6px_0_#111111]">
          <p className="font-display text-2xl uppercase">Loading campaign…</p>
        </div>
      }
    >
      <CampaignDetail id={id} />
    </Suspense>
  );
}
