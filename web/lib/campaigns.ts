// Public campaign reads (Phase 2).
// Creator-made campaigns live in Postgres; seed campaigns live in
// lib/seed.ts and are only a fallback when the database is missing or
// unreachable, so a live list never shows the same campaign twice.
// Every function here NEVER throws: no database, unreachable database,
// or a bad row all fall back to the seed module, so a public page can
// never crash on a DB call.

import { getDb } from "./db";
import {
  SEED_CAMPAIGNS,
  getCampaign as getSeedCampaign,
  type QuestCategory,
  type RewardToken,
  type SeedCampaign,
  type SeedQuest,
  type VerificationType,
} from "./seed";

export interface PublicCampaign extends SeedCampaign {
  source: "seed" | "db";
  // Creator display name from the User table (DB campaigns only).
  // Null when there is no real name yet: the page falls back to the
  // short wallet address. Seed campaigns leave this undefined.
  creatorName?: string | null;
}

// Auto-created users get a placeholder username like hunter-xqkskhu4
// (lib/hunter.ts) or creator-xqkskhu4 (POST /api/campaigns): the 8
// chars are a slice of the bech32 wallet address, not hex. That is not
// a name, so it never shows as one.
const PLACEHOLDER_USERNAME = /^(hunter|creator)-[a-z0-9]{8}$/;
function creatorDisplayName(username: string | null | undefined): string | null {
  if (!username) return null;
  if (PLACEHOLDER_USERNAME.test(username)) return null;
  return username;
}

const STATUS_MAP: Record<string, PublicCampaign["status"]> = {
  DRAFT: "draft",
  PENDING_REVIEW: "pending",
  ACTIVE: "active",
  PAUSED: "paused",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};

const TASK_MAP: Record<string, QuestCategory> = {
  SOCIAL: "social",
  ONCHAIN: "onchain",
  KNOWLEDGE: "knowledge",
  CONTRIBUTION: "contribution",
};

function toDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function taskConfigToString(cfg: unknown): string {
  if (cfg === null || cfg === undefined) return "";
  if (typeof cfg === "string") return cfg;
  if (typeof cfg === "object") {
    const o = cfg as Record<string, unknown>;
    if (typeof o.note === "string") return o.note;
    try {
      return JSON.stringify(cfg);
    } catch {
      return "";
    }
  }
  return String(cfg);
}

type DbCampaignWithRelations = {
  id: string;
  title: string;
  description: string;
  bannerImage: string | null;
  category: string;
  rewardPoolGnot: { toNumber(): number };
  rewardToken: string;
  rewardType: string | null;
  rewardExtras: unknown;
  eligibility: unknown;
  winnerCount: number;
  winnersAnnounced: boolean;
  raffleFeeGnot: { toNumber(): number };
  feeDestination: string;
  gasBudgetGnot: { toNumber(): number } | null;
  platformFeeMethod: string | null;
  platformFeeUsd: { toNumber(): number } | null;
  platformFeeGnot: { toNumber(): number } | null;
  evmChainId: number | null;
  depositTxHash: string | null;
  feeTxHash: string | null;
  status: string;
  startDate: Date;
  endDate: Date;
  creator: { username: string } | null;
  project: { name: string; description: string; walletAddress: string; bannerUrl: string | null; bannerPosition: string | null; logo: string | null };
  quests: {
    id: string;
    title: string;
    description: string;
    taskType: string;
    verificationType: string;
    required: boolean;
    xpReward: number;
    taskConfig: unknown;
  }[];
};

function mapDbCampaign(c: DbCampaignWithRelations, participants = 0): PublicCampaign {
  const quests: SeedQuest[] = c.quests.map((q) => ({
    id: q.id,
    title: q.title,
    description: q.description,
    taskType: TASK_MAP[q.taskType] ?? "contribution",
    verificationType:
      q.verificationType === "AUTOMATIC"
        ? ("automatic" as VerificationType)
        : ("manual" as VerificationType),
    required: q.required,
    xpReward: q.xpReward,
    taskConfig: taskConfigToString(q.taskConfig),
  }));
  const rewardType =
    c.rewardType === "FCFS" || c.rewardType === "OPEN_TO_ALL" || c.rewardType === "RANKING"
      ? c.rewardType
      : "LUCKY_DRAW";
  return {
    id: c.id,
    projectName: c.project.name,
    projectDescription: c.project.description,
    projectBannerUrl: c.project.bannerUrl ?? null,
    projectBannerPosition: c.project.bannerPosition ?? null,
    projectLogo: c.project.logo ?? null,
    title: c.title,
    description: c.description,
    category: c.category,
    creatorWallet: c.project.walletAddress,
    creatorName: creatorDisplayName(c.creator?.username),
    startDate: toDateStr(c.startDate),
    endDate: toDateStr(c.endDate),
    // Phase 3: real joins from the Participation table. Seed campaigns
    // keep their demo baseline plus real joins on top.
    participants,
    rewardPoolGnot: c.rewardPoolGnot.toNumber(),
    rewardToken: (c.rewardToken as RewardToken) ?? "GNOT",
    rewardType,
    rewardExtras:
      c.rewardExtras && typeof c.rewardExtras === "object"
        ? (c.rewardExtras as SeedCampaign["rewardExtras"])
        : undefined,
    eligibility: Array.isArray(c.eligibility)
      ? (c.eligibility as string[])
      : undefined,
    winnerCount: c.winnerCount ?? 50,
    winnersAnnounced: c.winnersAnnounced ?? false,
    raffleFeeGnot: c.raffleFeeGnot.toNumber(),
    // Fee destination is platform-only under the corrected model.
    // Legacy POOL/CREATOR rows (none exist, the DB was wiped) map to
    // platform as well, so old rows can never show the old rule.
    feeDestination: "platform",
    gasBudgetGnot: c.gasBudgetGnot ? c.gasBudgetGnot.toNumber() : 0,
    platformFeeMethod:
      c.platformFeeMethod === "GNOT" || c.platformFeeMethod === "STABLE"
        ? c.platformFeeMethod
        : undefined,
    platformFeeUsd: c.platformFeeUsd ? c.platformFeeUsd.toNumber() : undefined,
    platformFeeGnot: c.platformFeeGnot ? c.platformFeeGnot.toNumber() : undefined,
    evmChainId: c.evmChainId ?? undefined,
    depositTxHash: c.depositTxHash ?? undefined,
    feeTxHash: c.feeTxHash ?? undefined,
    status: STATUS_MAP[c.status] ?? "draft",
    quests,
    source: "db",
  };
}

function seedAsPublic(): PublicCampaign[] {
  return SEED_CAMPAIGNS.map((c) => ({ ...c, source: "seed" as const }));
}

/** Real join counts per DB campaign id. Never throws. */
async function participationCounts(): Promise<Map<string, number>> {
  const db = getDb();
  const out = new Map<string, number>();
  if (!db) return out;
  try {
    const rows = await db.participation.groupBy({
      by: ["campaignId"],
      _count: { _all: true },
    });
    for (const r of rows) out.set(r.campaignId, r._count._all);
  } catch {
    // Fall through with an empty map; counts just stay at baseline.
  }
  return out;
}

/** One joined proofer: identity for the Participants card. Never throws. */
export interface CampaignParticipant {
  username: string;
  walletAddress: string;
  joinedAt: string;
}

/** Who joined a campaign (paid the raffle fee, realm Join verified).
 * Seed campaigns keep participations under `seed-<id>`, so both keys
 * are read. Newest first, capped at 10: the card shows the 10 most
 * recent finishers, the rest hide behind the "and X more" line. */
export async function getCampaignParticipants(
  campaignId: string
): Promise<CampaignParticipant[]> {
  const db = getDb();
  if (!db) return [];
  try {
    const rows = await db.participation.findMany({
      where: { campaignId: { in: [campaignId, `seed-${campaignId}`] } },
      include: { user: { select: { username: true, walletAddress: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    return rows.map((r) => ({
      username: r.user.username,
      walletAddress: r.user.walletAddress,
      joinedAt: r.createdAt.toISOString(),
    }));
  } catch {
    return [];
  }
}

/** All public campaigns: DB campaigns (newest first). The seed module is
 * only a fallback when there is no database at all, so the live list
 * never shows the same campaign twice (DB row + seed copy). */
export async function getPublicCampaigns(): Promise<PublicCampaign[]> {
  const seed = seedAsPublic();
  const db = getDb();
  if (!db) return seed;
  try {
    const rows = await db.campaign.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        creator: { select: { username: true } },
        project: true,
        quests: { orderBy: { xpReward: "desc" } },
      },
    });
    const counts = await participationCounts();
    return (rows as unknown as DbCampaignWithRelations[]).map((r) =>
      mapDbCampaign(r, counts.get(r.id) ?? 0)
    );
  } catch {
    return seed;
  }
}

/** One public campaign by id: DB first, then the seed module. */
export async function getPublicCampaign(id: string): Promise<PublicCampaign | undefined> {
  const db = getDb();
  if (db) {
    try {
      const row = await db.campaign.findUnique({
        where: { id },
        include: {
          creator: { select: { username: true } },
          project: true,
          quests: true,
        },
      });
      if (row) {
        const counts = await participationCounts();
        return mapDbCampaign(
          row as unknown as DbCampaignWithRelations,
          counts.get(row.id) ?? 0
        );
      }
    } catch {
      // Fall through to the seed module below.
    }
  }
  const seed = getSeedCampaign(id);
  if (!seed) return undefined;
  const counts = await participationCounts();
  return {
    ...seed,
    source: "seed" as const,
    participants: seed.participants + (counts.get(`seed-${seed.id}`) ?? 0),
  };
}
