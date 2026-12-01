"use client";

// Edit a draft campaign (Phase 2). Loads the campaign through the API,
// maps it into builder state, and hands it to the shared CampaignBuilder.
// Non-draft campaigns are not editable here: the builder shows the honest
// locked state instead.

import { useEffect, useState } from "react";
import Link from "next/link";
import CampaignBuilder, {
  type BuilderInitial,
} from "@/components/creator/CampaignBuilder";
import TopNav from "@/components/layout/TopNav";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ApiQuest {
  title: string;
  description: string;
  taskType: string;
  verificationType: string;
  required: boolean;
  xpReward: number | string;
  taskConfig: { note?: string; meta?: Record<string, unknown> } | string | null;
  taskMeta?: Record<string, unknown> | null;
}

function toTaskMeta(
  q: ApiQuest
): { platform: "x" | "discord" | "telegram" | "link" | "other"; handle: string; inviteUrl: string; serverName: string; requireRole: boolean; roleName: string } {
  const raw =
    q.taskMeta && typeof q.taskMeta === "object"
      ? q.taskMeta
      : q.taskConfig && typeof q.taskConfig === "object" && q.taskConfig.meta
        ? (q.taskConfig.meta as Record<string, unknown>)
        : null;
  const platform =
    raw && typeof raw.platform === "string" &&
    ["x", "discord", "telegram", "link", "other"].includes(raw.platform)
      ? (raw.platform as "x" | "discord" | "telegram" | "link" | "other")
      : q.taskType === "SOCIAL"
        ? "x"
        : "other";
  return {
    platform,
    handle: typeof raw?.handle === "string" ? raw.handle : "",
    inviteUrl: typeof raw?.inviteUrl === "string" ? raw.inviteUrl : "",
    serverName: typeof raw?.serverName === "string" ? raw.serverName : "",
    requireRole: raw?.requireRole === true,
    roleName: typeof raw?.roleName === "string" ? raw.roleName : "",
  };
}

function toBuilderState(c: Record<string, unknown>): BuilderInitial {
  const quests = (c.quests as ApiQuest[]).map((q) => ({
    title: q.title,
    description: q.description,
    taskType: q.taskType as BuilderInitial["quests"][number]["taskType"],
    verificationType: q.verificationType as "AUTOMATIC" | "MANUAL",
    required: q.required,
    xpReward: String(q.xpReward),
    taskConfig:
      q.taskConfig && typeof q.taskConfig === "object" && typeof q.taskConfig.note === "string"
        ? q.taskConfig.note
        : typeof q.taskConfig === "string"
          ? q.taskConfig
          : "",
    taskMeta: toTaskMeta(q),
  }));
  const extras =
    c.rewardExtras && typeof c.rewardExtras === "object"
      ? (c.rewardExtras as Record<string, unknown>)
      : {};
  const proj =
    c.project && typeof c.project === "object"
      ? (c.project as Record<string, unknown>)
      : {};
  const nft =
    extras.nft && typeof extras.nft === "object" ? (extras.nft as Record<string, unknown>) : null;
  const discordRole =
    extras.discordRole && typeof extras.discordRole === "object"
      ? (extras.discordRole as Record<string, unknown>)
      : null;
  return {
    id: c.id as string,
    status: String(c.status).toLowerCase(),
    projectName: typeof proj.name === "string" ? proj.name : "",
    projectDescription: typeof proj.description === "string" ? proj.description : "",
    projectLogo: typeof proj.logo === "string" ? proj.logo : "",
    projectBannerUrl: typeof proj.bannerUrl === "string" ? proj.bannerUrl : "",
    projectBannerPosition:
      typeof proj.bannerPosition === "string" && proj.bannerPosition.trim()
        ? proj.bannerPosition
        : "50% 50%",
    title: c.title as string,
    description: c.description as string,
    category: c.category as string,
    startDate: String(c.startDate).slice(0, 10),
    endDate: String(c.endDate).slice(0, 10),
    rewardPoolGnot: String(Number(c.rewardPoolGnot)),
    rewardToken: (typeof c.rewardToken === "string" &&
    ["GNOT", "USDC", "USDT", "WHITELIST"].includes(c.rewardToken)
      ? c.rewardToken
      : "GNOT") as BuilderInitial["rewardToken"],
    rewardType: (typeof c.rewardType === "string" &&
    ["LUCKY_DRAW", "FCFS", "OPEN_TO_ALL", "RANKING"].includes(c.rewardType)
      ? c.rewardType
      : "LUCKY_DRAW") as BuilderInitial["rewardType"],
    rewardExtras: {
      nftEnabled: nft !== null,
      nftName: typeof nft?.name === "string" ? nft.name : "",
      nftLink: typeof nft?.link === "string" ? nft.link : "",
      discordRoleEnabled: discordRole !== null,
      discordServer: typeof discordRole?.server === "string" ? discordRole.server : "",
      discordRole: typeof discordRole?.role === "string" ? discordRole.role : "",
      pointsEnabled: typeof extras.points === "number",
      points: typeof extras.points === "number" ? String(extras.points) : "",
    },
    winnerCount: String(Number(c.winnerCount ?? 50)),
    raffleFeeGnot: "1",
    gasBudgetGnot: String(Number(c.gasBudgetGnot ?? 0)),
    platformFeeMethod:
      c.platformFeeMethod === "STABLE" ? "STABLE" : "GNOT",
    eligibility: Array.isArray(c.eligibility) ? (c.eligibility as string[]) : [],
    quests,
  };
}

export default function EditCampaignClient({ id }: { id: string }) {
  const [initial, setInitial] = useState<BuilderInitial | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch(`/api/campaigns/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load campaign.");
        if (alive) setInitial(toBuilderState(data.campaign));
      })
      .catch((e: unknown) => {
        if (alive) setError(String((e as Error)?.message ?? e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div>
        <TopNav title="Edit campaign" subtitle="Loading draft…" />
        <Card className="mt-6">
          <CardContent className="py-10 text-center text-sm text-ink-soft">Loading draft…</CardContent>
        </Card>
      </div>
    );
  }

  if (error || !initial) {
    return (
      <div>
        <TopNav title="Edit campaign" subtitle="Could not load this campaign" />
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Not found</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-ink-soft">{error ?? "This campaign does not exist."}</p>
            <Button asChild>
              <Link href="/creator">Back to Creator dashboard</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <CampaignBuilder initial={initial} mode="edit" />;
}
