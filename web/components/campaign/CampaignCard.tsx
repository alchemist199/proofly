import Link from "next/link";
import { ArrowUpRight, CalendarDays, Ticket } from "lucide-react";
import type { SeedCampaign } from "@/lib/seed";
import { perWinnerText, rewardLogo, shortAddr, winnersText } from "@/lib/seed";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

function categoryText(category: string) {
  return <span className="text-xs font-bold uppercase tracking-wide">{category}</span>;
}

// Quest card. Layout pattern: a wide banner on top (about 16:9),
// participants top-right on the banner, project logo on the
// bottom-right banner corner, then project name, quest title, and
// XP + reward pool as plain text below. The look stays Proofly:
// cream + black, orange accent, Bangers + Bricolage. No badges:
// XP and the pool are plain text, never pills or chips. Without a
// project banner the card falls back to the orange header block it
// always had, never a blank.
export default function CampaignCard({ campaign }: { campaign: SeedCampaign }) {
  const totalXp = campaign.quests.reduce((s, q) => s + q.xpReward, 0);
  const each = perWinnerText(campaign);
  const hasBanner = !!campaign.projectBannerUrl;
  const hasLogo = !!campaign.projectLogo;
  return (
    <Card className="flex flex-col overflow-hidden">
      {hasBanner ? (
        <div className="relative border-b-2 border-ink">
          <img
            src={campaign.projectBannerUrl ?? ""}
            alt=""
            className="aspect-video w-full object-cover"
            style={{ objectPosition: campaign.projectBannerPosition ?? "50% 50%" }}
          />
          <span className="absolute right-2 top-2 rounded bg-white px-2 py-0.5 text-xs font-bold">
            {campaign.participants} proofers
          </span>
          <span className="absolute bottom-2 left-2 rounded bg-white px-2 py-0.5 text-xs font-bold uppercase tracking-wide">
            {campaign.category}
          </span>
          {hasLogo ? (
            <img
              src={campaign.projectLogo ?? ""}
              alt={`${campaign.projectName} logo`}
              className="absolute -bottom-5 right-3 size-10 rounded-lg border-2 border-ink bg-white object-cover"
            />
          ) : null}
        </div>
      ) : (
        <div className="halftone border-b-2 border-ink bg-orange-500 px-5 py-3">
          <div className="flex items-center justify-between gap-2">
            {categoryText(campaign.category)}
            <span className="rounded bg-white px-2 py-0.5 text-xs font-bold">
              {campaign.source === "db" ? "Live" : "Example"} · {campaign.status}
            </span>
          </div>
        </div>
      )}
      <CardHeader className={cn("pb-2", hasBanner && hasLogo && "pt-7")}>
        {hasBanner ? (
          <div className="flex items-center justify-end">
            <span className="rounded bg-white px-2 py-0.5 text-xs font-bold">
              {campaign.source === "db" ? "Live" : "Example"} · {campaign.status}
            </span>
          </div>
        ) : null}
        <p className="font-display text-lg uppercase leading-none tracking-wide text-ink">
          {campaign.projectName}
        </p>
        <CardTitle>{campaign.title}</CardTitle>
        <p className="line-clamp-2 text-sm text-ink-soft">{campaign.description}</p>
      </CardHeader>
      <CardContent className="mt-auto space-y-3 pt-2">
        <div className="space-y-1 border-t-2 border-dashed border-ink/20 pt-3 text-sm font-bold">
          <p className="flex items-center justify-between gap-2">
            <span>{totalXp} XP</span>
            <span className="inline-flex items-center gap-1.5">
              {campaign.rewardToken === "WHITELIST" ? (
                <Ticket className="size-4" />
              ) : (
                <img
                  src={rewardLogo(campaign.rewardToken) ?? ""}
                  alt={campaign.rewardToken}
                  className="size-4"
                />
              )}
              {campaign.rewardToken === "WHITELIST"
                ? "Whitelist"
                : `${campaign.rewardPoolGnot} ${campaign.rewardToken} reward pool`}
            </span>
          </p>
          <p className="text-xs font-medium text-ink-soft">
            {winnersText(campaign)}
            {each ? ` · ${each}` : ""}
          </p>
        </div>
        <div className="flex items-center justify-between text-xs font-medium text-ink-soft">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3.5" /> Ends {campaign.endDate}
          </span>
          <span>{campaign.quests.length} quests</span>
        </div>
        <div className="flex items-center justify-between border-t-2 border-dashed border-ink/20 pt-3">
          <span className="text-xs text-ink-soft">
            by <span className="font-mono font-bold text-ink">{shortAddr(campaign.creatorWallet)}</span>
          </span>
          <Link
            href={`/campaigns/${campaign.id}`}
            className="inline-flex items-center gap-1 text-sm font-bold text-orange-700 hover:underline"
          >
            View campaign <ArrowUpRight className="size-4" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
