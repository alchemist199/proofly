// PROOFLY seed data (Phase 1).
// Clearly labeled seed data: static, local, NOT from the database.
// The database is seeded separately by prisma/seed.ts (same content).
// Nothing here is a verified submission, a real transaction, or a
// funded reward pool. Statuses shown in the UI are the seed statuses.

export type QuestCategory = "social" | "onchain" | "knowledge" | "contribution";
export type VerificationType = "automatic" | "manual";
export type CampaignStatus = "draft" | "pending" | "active" | "paused" | "completed" | "cancelled";

export interface SeedQuest {
  id: string;
  title: string;
  description: string;
  taskType: QuestCategory;
  verificationType: VerificationType;
  required: boolean;
  xpReward: number;
  taskConfig: string;
}

export type RewardToken = "GNOT" | "USDC" | "USDT" | "WHITELIST";

// How the reward is handed out. LUCKY_DRAW is the raffle (our model).
// FCFS, OPEN_TO_ALL, and RANKING are recorded with the campaign;
// their distribution is Phase 5, never pretended by the UI.
export type RewardType = "LUCKY_DRAW" | "FCFS" | "OPEN_TO_ALL" | "RANKING";

export interface RewardExtras {
  nft?: { name: string; link?: string };
  discordRole?: { server: string; role: string };
  points?: number;
}

// Token logo for a reward, as a path under /public. WHITELIST has no
// token: it renders as a ticket icon instead.
export function rewardLogo(token: RewardToken): string | null {
  if (token === "GNOT") return "/tokens/gnot.png";
  if (token === "USDC") return "/tokens/usdc.svg";
  if (token === "USDT") return "/tokens/usdt.svg";
  return null;
}

export interface SeedCampaign {
  id: string;
  projectName: string;
  projectDescription: string;
  // Project banner uploaded by the creator (JPEG data URL). Absent
  // means no banner: pages show their default, never a blank.
  projectBannerUrl?: string | null;
  // Banner crop position, CSS object-position like "50% 30%".
  // Absent means centered (50% 50%).
  projectBannerPosition?: string | null;
  // Project logo URL, shown on the banner corner. Absent: no logo.
  projectLogo?: string | null;
  title: string;
  description: string;
  category: string;
  creatorWallet: string;
  startDate: string;
  endDate: string;
  participants: number;
  rewardPoolGnot: number;
  rewardToken: RewardToken;
  // How the reward is handed out. Absent on seed rows: Lucky Draw.
  rewardType?: RewardType;
  // Extra rewards beyond the token pool (NFT, Discord role, points).
  rewardExtras?: RewardExtras;
  // Optional join requirements. Absent or empty means everyone can join.
  eligibility?: string[];
  // How many winners split the pool (WHITELIST: how many spots).
  winnerCount: number;
  // True once the draw has happened. Seed campaigns: never announced.
  winnersAnnounced?: boolean;
  raffleFeeGnot: number;
  feeDestination: "platform";
  // Gas sponsorship budget the creator puts in (GNOT). Gasless only
  // while this lasts, about 1 GNOT of gas per completer. 0 means no
  // sponsorship, the proofer pays their own gas.
  gasBudgetGnot: number;
  // Platform fee picked at publish time. Absent on seed rows.
  platformFeeMethod?: "GNOT" | "STABLE" | null;
  platformFeeUsd?: number | null;
  platformFeeGnot?: number | null;
  // On-chain payment proof, set by publish once verified. Absent on
  // seed rows and on campaigns published before real payments shipped.
  evmChainId?: number | null;
  depositTxHash?: string | null;
  feeTxHash?: string | null;
  status: CampaignStatus;
  quests: SeedQuest[];
  // Where this campaign came from. Seed rows are "seed"; rows read from
  // Postgres are stamped "db" by lib/campaigns.ts.
  source?: "seed" | "db";
}

// How many winners a campaign has. Null when the campaign has no
// winners yet (winnersAnnounced false in the DB).
export function winnersText(c: Pick<SeedCampaign, "winnerCount" | "rewardToken">): string {
  return c.rewardToken === "WHITELIST" ? `${c.winnerCount} spots` : `for ${c.winnerCount} winners`;
}

// What one winner gets, e.g. "10 USDC each". Null for WHITELIST (the
// prize is a spot, not an amount) and when the pool is 0.
export function perWinnerText(
  c: Pick<SeedCampaign, "rewardPoolGnot" | "rewardToken" | "winnerCount">
): string | null {
  const amount = perWinnerAmount(c);
  return amount === null ? null : `${amount} each`;
}

// Just the amount, e.g. "10 USDC". Same null rules as perWinnerText.
export function perWinnerAmount(
  c: Pick<SeedCampaign, "rewardPoolGnot" | "rewardToken" | "winnerCount">
): string | null {
  if (c.rewardToken === "WHITELIST" || c.rewardPoolGnot <= 0 || c.winnerCount <= 0) return null;
  return `${formatAmount(c.rewardPoolGnot / c.winnerCount)} ${c.rewardToken}`;
}

// Clean number: whole numbers print without decimals, the rest with at
// most 2 decimals and no trailing zeroes.
export function formatAmount(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return n
    .toFixed(2)
    .replace(/0$/, "")
    .replace(/\.$/, "");
}

// Claim window: winners have 14 days from the draw date to claim.
// After that the reward expires and goes back to Proofly.
export const CLAIM_WINDOW_DAYS = 14;

/** Deadline for a win: drawnAt + 14 days, as an ISO string. Null without a draw date. */
export function claimDeadlineIso(drawnAt: string | null | undefined): string | null {
  if (!drawnAt) return null;
  const d = new Date(drawnAt);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + CLAIM_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** Whole days left until the deadline (0 on the last day, negative once past). */
export function daysLeftUntil(deadlineIso: string | null | undefined, now = new Date()): number | null {
  if (!deadlineIso) return null;
  const ms = new Date(deadlineIso).getTime() - now.getTime();
  if (Number.isNaN(ms)) return null;
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/** Short date, e.g. "15 Dec 2026". */
export function formatClaimDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export const SEED_CAMPAIGNS: SeedCampaign[] = [
  {
    id: "gno-realms-bootcamp",
    projectName: "GnoBuilders",
    projectDescription:
      "Devs shipping the first Gno.land tutorials and tools.",
    title: "Gno Realms Bootcamp",
    description:
      "Your first realm on Gno.land. Connect your wallet, deploy the starter realm, pass a short quiz. Get verified, pay the fee, and you're in the raffle.",
    category: "On-chain",
    creatorWallet: "g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j",
    startDate: "2026-11-28",
    endDate: "2026-12-14",
    participants: 128,
    rewardPoolGnot: 500,
    rewardToken: "GNOT",
    winnerCount: 50,
    raffleFeeGnot: 1,
    feeDestination: "platform",
    gasBudgetGnot: 0,
    status: "active",
    quests: [
      {
        id: "gno-q1",
        title: "Connect your Gno wallet",
        description: "Connect with Adena. That address is you here.",
        taskType: "onchain",
        verificationType: "automatic",
        required: true,
        xpReward: 50,
        taskConfig: "Adena connect, Onyx testnet",
      },
      {
        id: "gno-q2",
        title: "Deploy a Gno realm",
        description: "Deploy the starter realm, paste the realm path as proof.",
        taskType: "onchain",
        verificationType: "automatic",
        required: true,
        xpReward: 200,
        taskConfig: "Realm path must start with gno.land/r/",
      },
      {
        id: "gno-q3",
        title: "Quiz: Gno basics",
        description: "Five questions about realms and the GnoVM. Get 4 right to pass.",
        taskType: "knowledge",
        verificationType: "automatic",
        required: true,
        xpReward: 100,
        taskConfig: "5 questions, pass at 4 correct",
      },
    ],
  },
  {
    id: "meteor-rush-rally",
    projectName: "Meteor Rush",
    projectDescription:
      "Anime side-scrolling survival shooter on Gno.land. Astra, Raven, and Zero vs the meteor storm.",
    title: "Meteor Rush Community Rally",
    description:
      "Spread the word and show your best run. Follow on X, repost the launch post, send in a clip. A human checks every clip before your raffle entry counts.",
    category: "Gaming",
    creatorWallet: "g1xqkskhu47t8u8kwmsmqym9epnrhcj9d202rzma",
    startDate: "2026-11-30",
    endDate: "2026-12-18",
    participants: 342,
    rewardPoolGnot: 500,
    rewardToken: "USDC",
    winnerCount: 50,
    raffleFeeGnot: 1,
    feeDestination: "platform",
    gasBudgetGnot: 0,
    status: "active",
    quests: [
      {
        id: "mr-q1",
        title: "Follow @meteorrush on X",
        description: "Follow the account. Stay following until the draw.",
        taskType: "social",
        verificationType: "manual",
        required: true,
        xpReward: 25,
        taskConfig: "X handle required as evidence",
      },
      {
        id: "mr-q2",
        title: "Repost the launch post",
        description: "Repost the pinned launch post with the hashtag.",
        taskType: "social",
        verificationType: "manual",
        required: true,
        xpReward: 25,
        taskConfig: "Repost link required as evidence",
      },
      {
        id: "mr-q3",
        title: "Submit a gameplay clip",
        description: "Record a run, 15-40 seconds, send the link. Best clips get featured.",
        taskType: "contribution",
        verificationType: "manual",
        required: false,
        xpReward: 150,
        taskConfig: "Video link, 15-40s, original footage only",
      },
    ],
  },
  {
    id: "special-quests",
    projectName: "Proofly",
    projectDescription:
      "The Proofly community quests. Small tasks, quick XP.",
    title: "Special Quests",
    description:
      "Quick community quests. Follow, join, say hi. A human checks each one before the XP lands.",
    category: "Social",
    creatorWallet: "g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j",
    startDate: "2026-12-01",
    endDate: "2026-12-18",
    participants: 0,
    rewardPoolGnot: 500,
    rewardToken: "USDT",
    winnerCount: 50,
    raffleFeeGnot: 1,
    feeDestination: "platform",
    gasBudgetGnot: 30,
    status: "active",
    quests: [
      {
        id: "sp-q1",
        title: "Follow @_gnoland on X",
        description: "Follow https://x.com/_gnoland. Stay following until the draw.",
        taskType: "social",
        verificationType: "manual",
        required: false,
        xpReward: 25,
        taskConfig: "X handle required as evidence. Link: https://x.com/_gnoland",
      },
      {
        id: "sp-q2",
        title: "Join the Gno.land Telegram",
        description: "Join https://t.me/gnoland and say hi.",
        taskType: "social",
        verificationType: "manual",
        required: false,
        xpReward: 25,
        taskConfig: "Telegram username required as evidence. Link: https://t.me/gnoland",
      },
      {
        id: "sp-q3",
        title: "Join the Gno.land Discord",
        description: "Join https://discord.gg/YFtMjWwUN7 and say hi.",
        taskType: "social",
        verificationType: "manual",
        required: false,
        xpReward: 25,
        taskConfig: "Discord username required as evidence. Link: https://discord.gg/YFtMjWwUN7",
      },
      {
        id: "sp-q4",
        title: "Follow @krisxyzzz on X",
        description: "Follow https://x.com/krisxyzzz. Stay following until the draw.",
        taskType: "social",
        verificationType: "manual",
        required: false,
        xpReward: 25,
        taskConfig: "X handle required as evidence. Link: https://x.com/krisxyzzz",
      },
    ],
  },
  {
    id: "akkadia-beta-access",
    projectName: "Akkadia",
    projectDescription:
      "Akkadia is a game world in beta. Craft. Connect. Own.",
    title: "Akkadia Beta Access",
    description:
      "Want into the Akkadia beta? Follow @_akkadia on X, register at beta.akkadia.land. Finish both and the access code is yours, after a quick manual check.",
    category: "Gaming",
    creatorWallet: "g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j",
    startDate: "2026-12-01",
    endDate: "2026-12-18",
    participants: 0,
    rewardPoolGnot: 0,
    rewardToken: "WHITELIST",
    winnerCount: 20,
    raffleFeeGnot: 1,
    feeDestination: "platform",
    gasBudgetGnot: 0,
    status: "active",
    quests: [
      {
        id: "ak-q1",
        title: "Follow @_akkadia on X",
        description: "Follow https://x.com/_akkadia. Stay following until you get the code.",
        taskType: "social",
        verificationType: "manual",
        required: true,
        xpReward: 25,
        taskConfig: "X handle required as evidence. Link: https://x.com/_akkadia",
      },
      {
        id: "ak-q2",
        title: "Register at beta.akkadia.land",
        description: "Sign up at https://beta.akkadia.land/ and send your username or email as proof.",
        taskType: "social",
        verificationType: "manual",
        required: true,
        xpReward: 50,
        taskConfig: "Registration at https://beta.akkadia.land/ required. Username or email as evidence.",
      },
    ],
  },
];

export const SEED_CATEGORIES = ["All", "On-chain", "Gaming", "DeFi", "Education", "Social", "Art"] as const;

export function getCampaign(id: string): SeedCampaign | undefined {
  return SEED_CAMPAIGNS.find((c) => c.id === id);
}

export function shortAddr(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}..${addr.slice(-4)}`;
}
