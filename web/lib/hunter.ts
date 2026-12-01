// Hunter server helpers (Phase 3).
// Public ids are what the UI sees. Seed campaigns live in Postgres under
// `seed-<id>` (prisma/seed.ts), creator-made campaigns under their own
// cuid. These helpers resolve a public id to the real DB row, or null.
// Identity is the connected Adena address; signed auth lands in Phase 4/6.

import type { PrismaClient } from "@prisma/client";
import { getCampaign as getSeedCampaign } from "./seed";
import { isGnoAddress } from "./validation";
import { getActiveStakeAmount, isFeeWaived, raffleFeeGnotFor } from "./stake";

export type Db = PrismaClient;

/** Public campaign id -> DB campaign id. Seed rows are `seed-<id>`. */
export function toDbCampaignId(publicId: string): string {
  return getSeedCampaign(publicId) ? `seed-${publicId}` : publicId;
}

/** Public quest id -> DB quest id, looked up inside one campaign. */
export async function resolveDbQuest(
  db: Db,
  campaignDbId: string,
  publicQuestId: string
): Promise<{
  id: string;
  title: string;
  verificationType: string;
  taskConfig: unknown;
  taskMeta: unknown;
} | null> {
  const quest = await db.quest.findFirst({
    where: {
      campaignId: campaignDbId,
      OR: [{ id: publicQuestId }, { id: `seed-${publicQuestId}` }],
    },
    select: { id: true, title: true, verificationType: true, taskConfig: true, taskMeta: true },
  });
  return quest;
}

export async function getDbCampaign(
  db: Db,
  publicId: string
): Promise<{
  id: string;
  title: string;
  status: string;
  startDate: Date;
  endDate: Date;
} | null> {
  return db.campaign.findUnique({
    where: { id: toDbCampaignId(publicId) },
    select: {
      id: true,
      title: true,
      status: true,
          startDate: true,
      endDate: true,
    },
  });
}

/** Find or create the hunter row for a wallet address. */
export async function getOrCreateHunter(db: Db, walletAddress: string) {
  return db.user.upsert({
    where: { walletAddress },
    update: {},
    create: {
      username: `hunter-${walletAddress.slice(2, 10)}`,
      walletAddress,
      role: "HUNTER",
    },
  });
}

/** Real joins for one campaign (DB rows only, not the seed baseline). */
export async function countParticipations(db: Db, campaignDbId: string): Promise<number> {
  return db.participation.count({ where: { campaignId: campaignDbId } });
}

/** Joined campaign ids for one wallet (DB campaign ids). */
export async function getJoinedDbCampaignIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db.participation.findMany({
    where: { userId },
    select: { campaignId: true },
  });
  return rows.map((r) => r.campaignId);
}

/** Parse + validate a wallet address from a query string or body field. */
export function readWallet(v: unknown): string | null {
  return isGnoAddress(v) ? (v as string) : null;
}

export interface HunterQuestStatus {
  questId: string;
  title: string;
  xpReward: number;
  required: boolean;
  status: string;
  evidenceReference: string | null;
  evidenceNote: string | null;
  submittedAt: string | null;
}

export interface HunterCampaign {
  campaignId: string;
  title: string;
  projectName: string;
  category: string;
  endDate: string;
  joinedAt: string;
  // Raffle: what the pool is, how many winners split it, whether the
  // draw happened, and whether this wallet won. isWinner is true only
  // when the database says the entry won AND the draw happened.
  rewardPoolGnot: number;
  rewardToken: string;
  winnerCount: number;
  winnersAnnounced: boolean;
  isWinner: boolean;
  // When the draw happened (ISO). The 14-day claim window runs from
  // this date. Null until the draw happens.
  drawnAt: string | null;
  // The network the reward pool was paid on (null until the campaign
  // is published with a real payment). Winners need it for the payout.
  evmChainId: number | null;
  quests: HunterQuestStatus[];
}

export interface HunterClaimRow {
  id: string;
  campaignId: string;
  campaignTitle: string;
  rewardAmountGnot: number;
  rewardToken: string;
  status: string;
  createdAt: string;
  transactionHash: string | null;
  payoutEvmAddress: string | null;
  payoutToken: string | null;
  payoutChainId: number | null;
}

export interface HunterSubmissionRow {
  id: string;
  campaignId: string;
  campaignTitle: string;
  questId: string;
  questTitle: string;
  status: string;
  evidenceReference: string | null;
  evidenceNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HunterStake {
  staked: number;
  feeWaived: boolean;
  raffleFeeGnot: number;
}

/**
 * Everything the hunter dashboard needs: joined campaigns with per-quest
 * status, and the full submission history. XP is the real accumulated
 * total from the User row: it grows only when a submission is verified
 * (lib/review.ts), never for a mere submission. Raffle entries are
 * counted from the RaffleEntry rows, which are created on approval.
 */
export async function getHunterOverview(db: Db, walletAddress: string): Promise<{
  walletAddress: string;
  xp: number;
  raffleEntries: number;
  joined: HunterCampaign[];
  submissions: HunterSubmissionRow[];
  claims: HunterClaimRow[];
  stake: HunterStake;
}> {
  const staked = await getActiveStakeAmount(db, walletAddress);
  const stake: HunterStake = {
    staked,
    feeWaived: isFeeWaived(staked),
    raffleFeeGnot: raffleFeeGnotFor(staked),
  };
  const user = await db.user.findUnique({ where: { walletAddress } });
  if (!user) {
    return { walletAddress, xp: 0, raffleEntries: 0, joined: [], submissions: [], claims: [], stake };
  }

  const participations = await db.participation.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    include: {
      campaign: {
        select: {
          id: true,
          title: true,
          category: true,
          endDate: true,
          rewardPoolGnot: true,
          rewardToken: true,
          winnerCount: true,
          winnersAnnounced: true,
          drawnAt: true,
          evmChainId: true,
          project: { select: { name: true } },
          quests: {
            orderBy: { xpReward: "desc" },
            select: { id: true, title: true, xpReward: true, required: true },
          },
        },
      },
    },
  });

  // The user's raffle entries for the campaigns above, if any.
  const entries = await db.raffleEntry.findMany({
    where: {
      userId: user.id,
      campaignId: { in: participations.map((p) => p.campaign.id) },
    },
    select: { campaignId: true, isWinner: true },
  });
  const entryByCampaign = new Map(entries.map((e) => [e.campaignId, e]));

  const submissions = await db.submission.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    include: {
      campaign: { select: { id: true, title: true } },
      quest: { select: { id: true, title: true } },
    },
  });

  const subByQuest = new Map(submissions.map((s) => [`${s.campaignId}:${s.questId}`, s]));

  const joined: HunterCampaign[] = participations.map((p) => ({
    campaignId: p.campaign.id,
    title: p.campaign.title,
    projectName: p.campaign.project.name,
    category: p.campaign.category,
    endDate: p.campaign.endDate.toISOString().slice(0, 10),
    joinedAt: p.createdAt.toISOString(),
    rewardPoolGnot: p.campaign.rewardPoolGnot.toNumber(),
    rewardToken: p.campaign.rewardToken,
    winnerCount: p.campaign.winnerCount,
    winnersAnnounced: p.campaign.winnersAnnounced,
    isWinner: p.campaign.winnersAnnounced && !!entryByCampaign.get(p.campaign.id)?.isWinner,
    drawnAt: p.campaign.drawnAt ? p.campaign.drawnAt.toISOString() : null,
    evmChainId: p.campaign.evmChainId ?? null,
    quests: p.campaign.quests.map((q) => {
      const s = subByQuest.get(`${p.campaign.id}:${q.id}`);
      return {
        questId: q.id,
        title: q.title,
        xpReward: q.xpReward,
        required: q.required,
        status: s ? s.status : "NOT_STARTED",
        evidenceReference: s?.evidenceReference ?? null,
        evidenceNote: s?.evidenceNote ?? null,
        submittedAt: s ? s.createdAt.toISOString() : null,
      };
    }),
  }));

  return {
    walletAddress,
    xp: user.xp,
    raffleEntries: await db.raffleEntry.count({ where: { userId: user.id } }),
    stake,
    joined,
    claims: (await db.claim.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      include: { campaign: { select: { id: true, title: true, rewardToken: true } } },
    })).map((cl) => ({
      id: cl.id,
      campaignId: cl.campaign.id,
      campaignTitle: cl.campaign.title,
      rewardAmountGnot: cl.rewardAmountGnot.toNumber(),
      rewardToken: cl.campaign.rewardToken,
      status: cl.status,
      createdAt: cl.createdAt.toISOString(),
      transactionHash: cl.transactionHash,
      payoutEvmAddress: cl.payoutEvmAddress,
      payoutToken: cl.payoutToken,
      payoutChainId: cl.payoutChainId,
    })),
    submissions: submissions.map((s) => ({
      id: s.id,
      campaignId: s.campaign.id,
      campaignTitle: s.campaign.title,
      questId: s.quest.id,
      questTitle: s.quest.title,
      status: s.status,
      evidenceReference: s.evidenceReference,
      evidenceNote: s.evidenceNote,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    })),
  };
}
