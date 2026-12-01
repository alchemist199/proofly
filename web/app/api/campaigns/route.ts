// Campaigns API (Phase 2).
// GET  /api/campaigns?creator=g1...   list a creator's campaigns
// POST /api/campaigns                 create a campaign as DRAFT with its
//                                     quests, in one transaction.
// The server validates every field (lib/validation.ts) and checks that
// the project belongs to the creator wallet in the body. Identity is the
// connected Adena address; signed auth lands in Phase 4/6.

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getDb } from "@/lib/db";
import { checkPoolMinimum } from "@/lib/pool-minimum";
import { resolveProject } from "@/lib/project-resolve";
import { isGnoAddress, validateCampaignInput } from "@/lib/validation";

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

export async function GET(req: Request) {
  const db = getDb();
  if (!db) return noDb();
  const creator = new URL(req.url).searchParams.get("creator") ?? "";
  if (!isGnoAddress(creator)) {
    return NextResponse.json({ error: "creator must be a valid Gno address (g1...)." }, { status: 400 });
  }
  try {
    const campaigns = await db.campaign.findMany({
      where: { creator: { walletAddress: creator } },
      orderBy: { createdAt: "desc" },
      select: campaignSelect,
    });
    return NextResponse.json({ campaigns });
  } catch (e) {
    // The database cannot be reached at all (wrong host, down, no
    // network). That is an availability problem, not a broken query,
    // so answer 503 and let the caller show an empty state instead of
    // a scary red banner. Any other error stays a 500.
    const msg = String(e);
    if (msg.includes("Can't reach database server") || msg.includes("P1001")) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }
    return NextResponse.json({ error: "Failed to read campaigns.", details: [String(e)] }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const db = getDb();
  if (!db) return noDb();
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
  // Minimum reward pool (user order 2026-12-01; GNOT minimum
  // changed to 100 GNOT the same day): 100 GNOT for GNOT pools,
  // $100 for USDC/USDT pools, whitelist exempt.
  const poolCheck = await checkPoolMinimum(v.rewardPoolGnot, v.rewardToken);
  if (!poolCheck.ok) {
    return NextResponse.json({ error: poolCheck.error }, { status: poolCheck.status });
  }
  try {
    const user = await db.user.upsert({
      where: { walletAddress: v.creatorWallet },
      update: { role: "CREATOR" },
      create: {
        username: `creator-${v.creatorWallet.slice(2, 10)}`,
        walletAddress: v.creatorWallet,
        role: "CREATOR",
      },
    });

    // No project picker anymore (user order 2026-12-01): find the
    // creator's project with this exact name, or create it. An empty
    // project name falls back to the quest title.
    const project = await resolveProject(db, {
      walletAddress: v.creatorWallet,
      ownerId: user.id,
      name: v.projectName ?? v.title,
      description: v.projectDescription ?? v.description.slice(0, 500),
      logo: v.projectLogo,
      bannerUrl: v.projectBannerUrl,
      bannerPosition: v.projectBannerPosition,
    });

    const campaign = await db.$transaction(async (tx) => {
      const created = await tx.campaign.create({
        data: {
          projectId: project.id,
          creatorId: user.id,
          title: v.title,
          description: v.description,
          bannerImage: v.bannerImage ?? null,
          category: v.category,
          rewardPoolGnot: String(v.rewardPoolGnot),
          rewardToken: v.rewardToken,
          rewardType: v.rewardType,
          rewardExtras: v.rewardExtras === undefined ? undefined : (v.rewardExtras as object),
          eligibility: v.eligibility === undefined ? undefined : v.eligibility,
          winnerCount: v.winnerCount,
          raffleFeeGnot: "1",
          feeDestination: "PLATFORM",
          gasBudgetGnot: String(v.gasBudgetGnot),
          platformFeeMethod: v.platformFeeMethod,
          platformFeeUsd: v.platformFeeUsd === undefined ? null : String(v.platformFeeUsd),
          platformFeeGnot: v.platformFeeGnot === undefined ? null : String(v.platformFeeGnot),
          status: "DRAFT",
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
          actorId: user.id,
          action: "campaign.create",
          entityType: "Campaign",
          entityId: created.id,
          metadata: { title: v.title, quests: v.quests.length },
        },
      });
      return created;
    });

    return NextResponse.json({ campaign }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: "Failed to create campaign.", details: [String(e)] }, { status: 500 });
  }
}
