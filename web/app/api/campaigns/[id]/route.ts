// Single-campaign API (Phase 2).
// GET   /api/campaigns/[id]   one campaign with quests + project
// PATCH /api/campaigns/[id]   replace a DRAFT campaign (fields + quests).
//                              Editing locks once the campaign leaves DRAFT;
//                              quest replacement is refused if any hunter
//                              has already submitted against a quest.

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getDb } from "@/lib/db";
import { checkPoolMinimum } from "@/lib/pool-minimum";
import { resolveProject } from "@/lib/project-resolve";
import { validateCampaignInput } from "@/lib/validation";

function noDb() {
  return NextResponse.json(
    { error: "Not available on this preview." },
    { status: 503 }
  );
}

// Quest check note + structured platform config as one Json value.
// The note stays first-class: lib/campaigns.ts reads .note for the
// proofer-facing text, and the structured fields live under .meta.
function toTaskConfigJson(q: {
  taskConfig?: string;
  taskMeta?: unknown;
}): Prisma.InputJsonObject | undefined {
  if (!q.taskConfig && !q.taskMeta) return undefined;
  const o: Record<string, unknown> = {};
  if (q.taskConfig) o.note = q.taskConfig;
  if (q.taskMeta) o.meta = q.taskMeta;
  return o as Prisma.InputJsonObject;
}


const campaignSelect = {
  id: true,
  title: true,
  description: true,
  bannerImage: true,
  category: true,
  rewardPoolGnot: true,
  rewardToken: true,
  rewardType: true,
  rewardExtras: true,
  eligibility: true,
  winnerCount: true,
  winnersAnnounced: true,
  raffleFeeGnot: true,
  feeDestination: true,
  gasBudgetGnot: true,
  platformFeeMethod: true,
  platformFeeUsd: true,
  platformFeeGnot: true,
  evmChainId: true,
  depositTxHash: true,
  feeTxHash: true,
  status: true,
  startDate: true,
  endDate: true,
  createdAt: true,
  projectId: true,
  project: { select: { id: true, name: true, description: true, logo: true, bannerUrl: true, bannerPosition: true, walletAddress: true } },
  quests: {
    select: {
      id: true,
      title: true,
      description: true,
      taskType: true,
      verificationType: true,
      required: true,
      xpReward: true,
      taskConfig: true,
      taskMeta: true,
    },
  },
} as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  if (!db) return noDb();
  const { id } = await params;
  try {
    const campaign = await db.campaign.findUnique({ where: { id }, select: campaignSelect });
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    return NextResponse.json({ campaign });
  } catch (e) {
    return NextResponse.json({ error: "Failed to read campaign.", details: [String(e)] }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  if (!db) return noDb();
  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch (e) {
    return NextResponse.json(
      { error: "Request body must be valid JSON.", details: [String(e)] },
      { status: 400 }
    );
  }
  const parsed = validateCampaignInput(body);
  if (!parsed.ok || !parsed.value) {
    return NextResponse.json({ error: "Invalid campaign.", details: parsed.errors }, { status: 400 });
  }
  const v = parsed.value;
  try {
    const existing = await db.campaign.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        rewardPoolGnot: true,
        rewardToken: true,
        project: { select: { walletAddress: true } },
        creatorId: true,
      },
    });
    if (!existing) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    if (existing.status !== "DRAFT") {
      return NextResponse.json(
        { error: `Only a draft can be edited (this campaign is ${existing.status}).` },
        { status: 409 }
      );
    }
    if (existing.project.walletAddress !== v.creatorWallet) {
      return NextResponse.json(
        { error: "That campaign belongs to a different wallet." },
        { status: 403 }
      );
    }
    // Minimum reward pool: $100 per quest (user order 2026-12-01).
    // It applies only when the edit changes the pool amount or its
    // token. Editing anything else keeps the old pool, even if that
    // pool was created before this rule (for example the seed
    // campaigns at 500 GNOT).
    const poolChanged =
      String(v.rewardPoolGnot) !== existing.rewardPoolGnot.toString() ||
      v.rewardToken !== existing.rewardToken;
    if (poolChanged) {
      const poolCheck = await checkPoolMinimum(v.rewardPoolGnot, v.rewardToken);
      if (!poolCheck.ok) {
        return NextResponse.json({ error: poolCheck.error }, { status: poolCheck.status });
      }
    }
    const submissionCount = await db.submission.count({ where: { campaignId: id } });
    if (submissionCount > 0) {
      return NextResponse.json(
        { error: "Quests cannot be changed once proofers have submitted." },
        { status: 409 }
      );
    }

    // No project picker anymore (user order 2026-12-01): find the
    // creator's project with this exact name, or create it. An empty
    // project name falls back to the quest title.
    const project = await resolveProject(db, {
      walletAddress: v.creatorWallet,
      ownerId: existing.creatorId,
      name: v.projectName ?? v.title,
      description: v.projectDescription ?? v.description.slice(0, 500),
      logo: v.projectLogo,
      bannerUrl: v.projectBannerUrl,
      bannerPosition: v.projectBannerPosition,
    });

    const campaign = await db.$transaction(async (tx) => {
      await tx.quest.deleteMany({ where: { campaignId: id } });
      const updated = await tx.campaign.update({
        where: { id },
        data: {
          projectId: project.id,
          title: v.title,
          description: v.description,
          bannerImage: v.bannerImage ?? null,
          category: v.category,
          rewardPoolGnot: String(v.rewardPoolGnot),
          rewardToken: v.rewardToken,
          rewardType: v.rewardType,
          rewardExtras: v.rewardExtras === undefined ? Prisma.DbNull : (v.rewardExtras as Prisma.InputJsonObject),
          eligibility: v.eligibility === undefined ? Prisma.DbNull : v.eligibility,
          winnerCount: v.winnerCount,
          raffleFeeGnot: "1",
          feeDestination: "PLATFORM",
          gasBudgetGnot: String(v.gasBudgetGnot),
          platformFeeMethod: v.platformFeeMethod,
          platformFeeUsd: v.platformFeeUsd === undefined ? null : String(v.platformFeeUsd),
          platformFeeGnot: v.platformFeeGnot === undefined ? null : String(v.platformFeeGnot),
          startDate: new Date(`${v.startDate}T00:00:00Z`),
          endDate: new Date(`${v.endDate}T00:00:00Z`),
          quests: {
            create: v.quests.map((q) => ({
              title: q.title,
              description: q.description,
              taskType: q.taskType as "SOCIAL" | "ONCHAIN" | "KNOWLEDGE" | "CONTRIBUTION",
              verificationType: q.verificationType as "AUTOMATIC" | "MANUAL",
              required: q.required,
              xpReward: q.xpReward,
              taskConfig: toTaskConfigJson(q),
              taskMeta:
                q.taskMeta === undefined
                  ? undefined
                  : (q.taskMeta as unknown as Prisma.InputJsonObject),
            })),
          },
        },
        select: campaignSelect,
      });
      await tx.auditLog.create({
        data: {
          actorId: existing.creatorId,
          action: "campaign.update",
          entityType: "Campaign",
          entityId: id,
          metadata: { title: v.title, quests: v.quests.length },
        },
      });
      return updated;
    });

    return NextResponse.json({ campaign });
  } catch (e) {
    return NextResponse.json({ error: "Failed to update campaign.", details: [String(e)] }, { status: 500 });
  }
}
