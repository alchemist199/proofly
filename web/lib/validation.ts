// Shared server-side validation for creator input (Phase 2).
// The API routes are the authority; the builder mirrors these rules
// client-side for UX only. Never trust frontend-sent values.

export const CAMPAIGN_CATEGORIES = [
  "On-chain",
  "Gaming",
  "DeFi",
  "Education",
  "Social",
  "Art",
] as const;

export type CampaignCategory = (typeof CAMPAIGN_CATEGORIES)[number];

export const QUEST_TYPES = ["SOCIAL", "ONCHAIN", "KNOWLEDGE", "CONTRIBUTION"] as const;
export const VERIFICATION_TYPES = ["AUTOMATIC", "MANUAL"] as const;
export const REWARD_TOKENS = ["GNOT", "USDC", "USDT", "WHITELIST"] as const;
export type RewardToken = (typeof REWARD_TOKENS)[number];
export const REWARD_TYPES = ["LUCKY_DRAW", "FCFS", "OPEN_TO_ALL", "RANKING"] as const;
export type RewardType = (typeof REWARD_TYPES)[number];

// Minimum reward pool per quest (user order 2026-12-01; GNOT minimum
// changed to 100 GNOT on 2026-12-01, user order the same day).
// GNOT pools need at least 100 GNOT, counted in GNOT, no price
// lookup. USDC/USDT pools need at least $100, 1:1. Whitelist has
// no pool and is exempt.
export const MIN_REWARD_POOL_USD = 100;
export const MIN_REWARD_POOL_GNOT = 100;

// Dollar value of a pool, or null when a GNOT pool cannot be valued
// because the live price is unknown. Never invent a price.
export function rewardPoolUsd(
  pool: number,
  token: RewardToken,
  gnotUsdPerGnot: number | null
): number | null {
  if (token === "WHITELIST") return 0;
  if (token === "GNOT") {
    return gnotUsdPerGnot === null || !Number.isFinite(gnotUsdPerGnot)
      ? null
      : pool * gnotUsdPerGnot;
  }
  return pool;
}

// null = the pool passes, "price-unknown" = a stable pool cannot be
// valued right now (kept for callers; GNOT needs no price),
// "below-minimum" = under 100 GNOT for GNOT pools, under $100 for
// USDC/USDT pools. Whitelist is exempt.
export function poolMinimumStatus(
  pool: number,
  token: RewardToken,
  gnotUsdPerGnot: number | null
): null | "price-unknown" | "below-minimum" {
  if (token === "WHITELIST") return null;
  if (token === "GNOT") {
    return pool < MIN_REWARD_POOL_GNOT ? "below-minimum" : null;
  }
  const usd = rewardPoolUsd(pool, token, gnotUsdPerGnot);
  if (usd === null) return "price-unknown";
  return usd < MIN_REWARD_POOL_USD ? "below-minimum" : null;
}
export const TASK_PLATFORMS = ["x", "discord", "telegram", "link", "other"] as const;
export type TaskPlatform = (typeof TASK_PLATFORMS)[number];

export interface TaskMeta {
  platform: TaskPlatform;
  handle?: string;
  inviteUrl?: string;
  serverName?: string;
  requireRole?: boolean;
  roleName?: string;
}

export interface RewardExtrasInput {
  nft?: { name: string; link?: string };
  discordRole?: { server: string; role: string };
  points?: number;
}

const GNO_ADDRESS_RE = /^g1[a-z0-9]{38}$/;
const HTTPS_URL_RE = /^https:\/\/\S{1,500}$/;

export function isGnoAddress(v: unknown): v is string {
  return typeof v === "string" && GNO_ADDRESS_RE.test(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function strLen(v: string, min: number, max: number): boolean {
  const n = v.trim().length;
  return n >= min && n <= max;
}

function isInt(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

function isMoney(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

export interface QuestInput {
  title: string;
  description: string;
  taskType: string;
  verificationType: string;
  required: boolean;
  xpReward: number;
  taskConfig?: string;
  taskMeta?: TaskMeta;
}

export interface CampaignInput {
  // No project picker anymore (user order 2026-12-01): the creator
  // just types the project name in the quest form, and the API finds
  // or creates the project. Empty projectName falls back to the quest
  // title at save time.
  projectName?: string;
  projectDescription?: string;
  projectLogo?: string;
  // Project banner uploaded in the quest form: a client-downscaled
  // JPEG data URL (same pattern as profile photos). Empty = no banner.
  projectBannerUrl?: string;
  // Banner crop position, CSS object-position like "50% 30%".
  // Empty = centered (50% 50%).
  projectBannerPosition?: string;
  creatorWallet: string;
  title: string;
  description: string;
  bannerImage?: string;
  category: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  rewardPoolGnot: number;
  rewardToken: RewardToken;
  rewardType?: RewardType;
  rewardExtras?: RewardExtrasInput;
  eligibility?: string[];
  winnerCount?: number;
  raffleFeeGnot: number;
  feeDestination: "platform";
  gasBudgetGnot: number;
  // Platform fee picked at publish: $15 either way, STABLE in
  // USDC/USDT on EVM, GNOT as 15 GNOT flat (1 GNOT counted as $1,
  // no live price). platformFeeGnot is 15 when the method is GNOT.
  // All optional; the fee is only recorded, never charged here
  // (Phase 5/6).
  platformFeeMethod?: "GNOT" | "STABLE";
  platformFeeUsd?: number;
  platformFeeGnot?: number;
  quests: QuestInput[];
}

export interface ProjectInput {
  name: string;
  description: string;
  logo?: string;
  walletAddress: string;
}

export interface ValidationResult<T> {
  ok: boolean;
  errors: string[];
  value: T | null;
}

function parseDateField(v: unknown, label: string, errors: string[]): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    errors.push(`${label} must be a date (YYYY-MM-DD).`);
    return null;
  }
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
    errors.push(`${label} is not a real calendar date.`);
    return null;
  }
  return v;
}

export function validateProjectInput(body: unknown): ValidationResult<ProjectInput> {
  const errors: string[] = [];
  const b = (body ?? {}) as Record<string, unknown>;

  if (!isNonEmptyString(b.name) || !strLen(b.name, 3, 80)) {
    errors.push("Project name must be 3-80 characters.");
  }
  if (!isNonEmptyString(b.description) || !strLen(b.description, 10, 500)) {
    errors.push("Project description must be 10-500 characters.");
  }
  if (b.logo !== undefined && b.logo !== "" && b.logo !== null) {
    if (typeof b.logo !== "string" || !HTTPS_URL_RE.test(b.logo)) {
      errors.push("Project logo must be an https:// URL.");
    }
  }
  if (!isGnoAddress(b.walletAddress)) {
    errors.push("walletAddress must be a valid Gno address (g1...).");
  }

  if (errors.length > 0) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: [],
    value: {
      name: (b.name as string).trim(),
      description: typeof b.description === "string" ? b.description.trim() : "",
      logo: typeof b.logo === "string" && b.logo.trim() ? b.logo.trim() : undefined,
      walletAddress: b.walletAddress as string,
    },
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validateTaskMeta(v: unknown, label: string, errors: string[]): TaskMeta | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (!isPlainObject(v)) {
    errors.push(`${label}: task config must be an object.`);
    return undefined;
  }
  const platform =
    typeof v.platform === "string" && (TASK_PLATFORMS as readonly string[]).includes(v.platform)
      ? (v.platform as TaskPlatform)
      : null;
  if (platform === null) {
    errors.push(`${label}: platform must be one of ${TASK_PLATFORMS.join(", ")}.`);
    return undefined;
  }
  const meta: TaskMeta = { platform };
  if (v.handle !== undefined && v.handle !== null && v.handle !== "") {
    if (typeof v.handle !== "string" || v.handle.trim().length > 100) {
      errors.push(`${label}: handle must be at most 100 characters.`);
    } else {
      meta.handle = v.handle.trim().replace(/^@/, "");
    }
  }
  if (v.inviteUrl !== undefined && v.inviteUrl !== null && v.inviteUrl !== "") {
    if (typeof v.inviteUrl !== "string" || !HTTPS_URL_RE.test(v.inviteUrl)) {
      errors.push(`${label}: invite link must be an https:// URL.`);
    } else {
      meta.inviteUrl = v.inviteUrl.trim();
    }
  }
  if (v.serverName !== undefined && v.serverName !== null && v.serverName !== "") {
    if (typeof v.serverName !== "string" || v.serverName.trim().length > 120) {
      errors.push(`${label}: server name must be at most 120 characters.`);
    } else {
      meta.serverName = v.serverName.trim();
    }
  }
  if (v.requireRole !== undefined && v.requireRole !== null && v.requireRole !== "") {
    if (typeof v.requireRole !== "boolean") {
      errors.push(`${label}: require role must be true or false.`);
    } else {
      meta.requireRole = v.requireRole;
    }
  }
  if (v.roleName !== undefined && v.roleName !== null && v.roleName !== "") {
    if (typeof v.roleName !== "string" || v.roleName.trim().length > 120) {
      errors.push(`${label}: role name must be at most 120 characters.`);
    } else {
      meta.roleName = v.roleName.trim();
    }
  }
  return meta;
}

function validateRewardExtras(v: unknown, errors: string[]): RewardExtrasInput | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (!isPlainObject(v)) {
    errors.push("Reward extras must be an object.");
    return undefined;
  }
  const out: RewardExtrasInput = {};
  if (v.nft !== undefined && v.nft !== null && v.nft !== "") {
    if (!isPlainObject(v.nft) || !isNonEmptyString(v.nft.name) || !strLen(v.nft.name, 1, 120)) {
      errors.push("NFT reward needs a name of at most 120 characters.");
    } else {
      const nft: { name: string; link?: string } = { name: (v.nft.name as string).trim() };
      if (v.nft.link !== undefined && v.nft.link !== null && v.nft.link !== "") {
        if (typeof v.nft.link !== "string" || !HTTPS_URL_RE.test(v.nft.link)) {
          errors.push("NFT link must be an https:// URL.");
        } else {
          nft.link = v.nft.link.trim();
        }
      }
      out.nft = nft;
    }
  }
  if (v.discordRole !== undefined && v.discordRole !== null && v.discordRole !== "") {
    if (
      !isPlainObject(v.discordRole) ||
      !isNonEmptyString(v.discordRole.server) ||
      !strLen(v.discordRole.server, 1, 120) ||
      !isNonEmptyString(v.discordRole.role) ||
      !strLen(v.discordRole.role, 1, 120)
    ) {
      errors.push("Discord role reward needs a server and a role name (at most 120 characters each).");
    } else {
      out.discordRole = {
        server: (v.discordRole.server as string).trim(),
        role: (v.discordRole.role as string).trim(),
      };
    }
  }
  if (v.points !== undefined && v.points !== null && v.points !== "") {
    if (!isInt(v.points, 1, 1_000_000)) {
      errors.push("Points reward must be a whole number between 1 and 1000000.");
    } else {
      out.points = v.points;
    }
  }
  return out;
}

export function validateCampaignInput(body: unknown): ValidationResult<CampaignInput> {
  const errors: string[] = [];
  const b = (body ?? {}) as Record<string, unknown>;

  // No project picker anymore (user order 2026-12-01): the creator
  // just types the project name in the form, and the API finds or
  // creates the project. An empty name falls back to the quest title
  // at save time, so none of these fields is required here.
  let projectName: string | undefined;
  if (b.projectName !== undefined && b.projectName !== null && b.projectName !== "") {
    if (typeof b.projectName !== "string" || !strLen(b.projectName, 3, 80)) {
      errors.push("Project name must be 3-80 characters.");
    } else {
      projectName = b.projectName.trim();
    }
  }
  let projectDescription: string | undefined;
  if (b.projectDescription !== undefined && b.projectDescription !== null && b.projectDescription !== "") {
    if (typeof b.projectDescription !== "string" || !strLen(b.projectDescription, 10, 500)) {
      errors.push("Project description must be 10-500 characters.");
    } else {
      projectDescription = b.projectDescription.trim();
    }
  }
  let projectLogo: string | undefined;
  if (b.projectLogo !== undefined && b.projectLogo !== null && b.projectLogo !== "") {
    if (typeof b.projectLogo !== "string" || !HTTPS_URL_RE.test(b.projectLogo)) {
      errors.push("Project logo must be an https:// URL.");
    } else {
      projectLogo = b.projectLogo.trim();
    }
  }
  // Banner comes only from the form uploader: a downscaled JPEG data
  // URL, at most ~2,000,000 characters (about 1.5MB). Anything else
  // is rejected; a missing banner is fine.
  let projectBannerUrl: string | undefined;
  if (b.projectBannerUrl !== undefined && b.projectBannerUrl !== null && b.projectBannerUrl !== "") {
    if (
      typeof b.projectBannerUrl !== "string" ||
      !b.projectBannerUrl.startsWith("data:image/jpeg;base64,") ||
      b.projectBannerUrl.length > 2_000_000
    ) {
      errors.push("Project banner must be an uploaded JPEG image.");
    } else {
      projectBannerUrl = b.projectBannerUrl;
    }
  }
  // Banner crop position: two percentages, "50% 30%". Anything
  // else is rejected; a missing position means centered.
  let projectBannerPosition: string | undefined;
  if (
    b.projectBannerPosition !== undefined &&
    b.projectBannerPosition !== null &&
    b.projectBannerPosition !== ""
  ) {
    const parts =
      typeof b.projectBannerPosition === "string" ? b.projectBannerPosition.trim().split(/\s+/) : [];
    const nums = parts.map((p) => (/^(\d{1,3}(\.\d+)?)%$/.test(p) ? Number(p.slice(0, -1)) : NaN));
    if (parts.length !== 2 || nums.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) {
      errors.push("Banner position must be two percentages, like 50% 30%.");
    } else {
      projectBannerPosition = `${nums[0]}% ${nums[1]}%`;
    }
  }
  if (!isGnoAddress(b.creatorWallet)) {
    errors.push("creatorWallet must be a valid Gno address (g1...).");
  }
  if (!isNonEmptyString(b.title) || !strLen(b.title, 3, 120)) {
    errors.push("Campaign title must be 3-120 characters.");
  }
  if (
    typeof b.description === "string" &&
    b.description.trim() &&
    !strLen(b.description.trim(), 10, 2000)
  ) {
    errors.push("Campaign description must be 10-2000 characters when filled.");
  }
  if (b.bannerImage !== undefined && b.bannerImage !== "" && b.bannerImage !== null) {
    const isUrl = typeof b.bannerImage === "string" && HTTPS_URL_RE.test(b.bannerImage);
    const isUpload =
      typeof b.bannerImage === "string" &&
      b.bannerImage.startsWith("data:image/jpeg;base64,") &&
      b.bannerImage.length <= 2_000_000;
    if (!isUrl && !isUpload) {
      errors.push("Banner image must be an https:// URL or an uploaded JPEG image.");
    }
  }
  if (typeof b.category !== "string" || !(CAMPAIGN_CATEGORIES as readonly string[]).includes(b.category)) {
    errors.push(`Category must be one of: ${CAMPAIGN_CATEGORIES.join(", ")}.`);
  }

  const startDate = parseDateField(b.startDate, "Start date", errors);
  const endDate = parseDateField(b.endDate, "End date", errors);
  if (startDate && endDate) {
    if (new Date(`${endDate}T00:00:00Z`) <= new Date(`${startDate}T00:00:00Z`)) {
      errors.push("End date must be after the start date.");
    }
    const spanDays =
      (new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) /
      86_400_000;
    if (spanDays > 365) errors.push("A campaign can run at most 365 days.");
  }

  const rewardToken =
    typeof b.rewardToken === "string" && (REWARD_TOKENS as readonly string[]).includes(b.rewardToken)
      ? (b.rewardToken as RewardToken)
      : b.rewardToken === undefined || b.rewardToken === null || b.rewardToken === ""
        ? "GNOT"
        : null;
  if (rewardToken === null) {
    errors.push("Reward token must be GNOT, USDC, USDT, or WHITELIST.");
  }
  const isWhitelist = rewardToken === "WHITELIST";
  if (isWhitelist) {
    if (b.rewardPoolGnot !== 0) {
      errors.push("Whitelist campaigns have no reward pool amount.");
    }
  } else if (!isMoney(b.rewardPoolGnot, 0.000001, 1_000_000)) {
    errors.push("Reward pool must be more than 0 and at most 1000000.");
  }
  const rewardType =
    typeof b.rewardType === "string" && (REWARD_TYPES as readonly string[]).includes(b.rewardType)
      ? (b.rewardType as RewardType)
      : b.rewardType === undefined || b.rewardType === null || b.rewardType === ""
        ? "LUCKY_DRAW"
        : null;
  if (rewardType === null) {
    errors.push("Reward type must be Lucky Draw, FCFS, Open to All, or Ranking.");
  }
  const rewardExtras = validateRewardExtras(b.rewardExtras, errors);
  let eligibility: string[] | undefined;
  if (b.eligibility !== undefined && b.eligibility !== null && b.eligibility !== "") {
    if (
      !Array.isArray(b.eligibility) ||
      b.eligibility.length > 10 ||
      b.eligibility.some((r) => typeof r !== "string" || r.trim().length < 3 || r.trim().length > 200)
    ) {
      errors.push("Eligibility requirements must be at most 10 lines of 3-200 characters each.");
    } else {
      eligibility = (b.eligibility as string[]).map((r) => r.trim()).filter((r) => r.length > 0);
    }
  }
  // Winner count: how many winners split the pool (whitelist: spots).
  const winnerCount =
    b.winnerCount === undefined || b.winnerCount === null || b.winnerCount === ""
      ? 50
      : b.winnerCount;
  if (!isInt(winnerCount, 1, 1000)) {
    errors.push("Winner count must be a whole number between 1 and 1000.");
  }
  // Raffle fee is fixed platform-wide: 1 GNOT, paid to Proofly when a
  // proofer submits verification. It never goes into the prize pool,
  // so there is no fee vs pool check anymore. WHITELIST pool 0 with
  // fee 1 is fine.
  if (b.raffleFeeGnot !== 1) {
    errors.push("Raffle fee is 1 GNOT for every campaign.");
  }
  const gasBudget =
    b.gasBudgetGnot === undefined || b.gasBudgetGnot === null || b.gasBudgetGnot === ""
      ? 0
      : b.gasBudgetGnot;
  if (!isMoney(gasBudget, 0, 1000)) {
    errors.push("Gas budget must be between 0 and 1000 GNOT.");
  }
  // Platform fee: $15 either way, STABLE in USDC/USDT on EVM, GNOT
  // as 15 GNOT flat (1 GNOT counted as $1, no live price). The fee
  // is only recorded here.
  const platformFeeMethod =
    b.platformFeeMethod === undefined || b.platformFeeMethod === null || b.platformFeeMethod === ""
      ? "GNOT"
      : b.platformFeeMethod === "GNOT" || b.platformFeeMethod === "STABLE"
        ? b.platformFeeMethod
        : null;
  if (platformFeeMethod === null) {
    errors.push("Platform fee must be paid in GNOT or in USDC/USDT.");
  }
  const platformFeeUsd =
    b.platformFeeUsd === undefined || b.platformFeeUsd === null || b.platformFeeUsd === ""
      ? 15
      : b.platformFeeUsd;
  if (platformFeeUsd !== 15) {
    errors.push("Platform fee is $15.");
  }
  const platformFeeGnot =
    b.platformFeeGnot === undefined || b.platformFeeGnot === null || b.platformFeeGnot === ""
      ? undefined
      : b.platformFeeGnot;
  if (platformFeeGnot !== undefined && !isMoney(platformFeeGnot, 0, 100000)) {
    errors.push("Platform fee in GNOT must be between 0 and 100000.");
  }
  if (
    platformFeeMethod === "GNOT" &&
    platformFeeGnot !== undefined &&
    platformFeeGnot !== 15
  ) {
    errors.push("The GNOT platform fee is 15 GNOT.");
  }
  if (
    b.feeDestination !== undefined &&
    b.feeDestination !== null &&
    b.feeDestination !== "" &&
    b.feeDestination !== "platform"
  ) {
    errors.push('Fee destination is always "platform".');
  }

  const questsRaw = b.quests;
  if (!Array.isArray(questsRaw) || questsRaw.length < 1 || questsRaw.length > 20) {
    errors.push("A campaign needs 1-20 quests.");
  } else {
    let requiredCount = 0;
    questsRaw.forEach((q, i) => {
      const qq = (q ?? {}) as Record<string, unknown>;
      const label = `Quest ${i + 1}`;
      if (!isNonEmptyString(qq.title) || !strLen(qq.title, 3, 120)) {
        errors.push(`${label}: title must be 3-120 characters.`);
      }
      if (!isNonEmptyString(qq.description) || !strLen(qq.description, 3, 500)) {
        errors.push(`${label}: description must be 3-500 characters.`);
      }
      if (typeof qq.taskType !== "string" || !(QUEST_TYPES as readonly string[]).includes(qq.taskType)) {
        errors.push(`${label}: task type must be one of ${QUEST_TYPES.join(", ")}.`);
      }
      if (
        typeof qq.verificationType !== "string" ||
        !(VERIFICATION_TYPES as readonly string[]).includes(qq.verificationType)
      ) {
        errors.push(`${label}: verification must be AUTOMATIC or MANUAL.`);
      }
      if (typeof qq.required !== "boolean") {
        errors.push(`${label}: required must be true or false.`);
      } else if (qq.required) {
        requiredCount += 1;
      }
      if (!isInt(qq.xpReward, 1, 10_000)) {
        errors.push(`${label}: XP reward must be a whole number between 1 and 10000.`);
      }
      if (qq.taskConfig !== undefined && qq.taskConfig !== null && qq.taskConfig !== "") {
        if (typeof qq.taskConfig !== "string" || qq.taskConfig.length > 500) {
          errors.push(`${label}: task config must be text of at most 500 characters.`);
        }
      }
      validateTaskMeta(qq.taskMeta, label, errors);
    });
    if (requiredCount === 0) errors.push("At least one quest must be required.");
  }

  if (errors.length > 0) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: [],
    value: {
      projectName,
      projectDescription,
      projectLogo,
      projectBannerUrl,
      projectBannerPosition,
      creatorWallet: b.creatorWallet as string,
      title: (b.title as string).trim(),
      description: typeof b.description === "string" ? b.description.trim() : "",
      bannerImage:
        typeof b.bannerImage === "string" && b.bannerImage.trim() ? b.bannerImage.trim() : undefined,
      category: b.category as string,
      startDate: startDate as string,
      endDate: endDate as string,
      rewardPoolGnot: b.rewardPoolGnot as number,
      rewardToken: (rewardToken ?? "GNOT") as RewardToken,
      rewardType: (rewardType ?? "LUCKY_DRAW") as RewardType,
      rewardExtras,
      eligibility,
      winnerCount: winnerCount as number,
      raffleFeeGnot: 1,
      feeDestination: "platform",
      gasBudgetGnot: (b.gasBudgetGnot === undefined || b.gasBudgetGnot === null || b.gasBudgetGnot === ""
        ? 0
        : b.gasBudgetGnot) as number,
      platformFeeMethod: (platformFeeMethod ?? "GNOT") as "GNOT" | "STABLE",
      platformFeeUsd: platformFeeUsd as number,
      platformFeeGnot: platformFeeGnot as number | undefined,
      quests: (questsRaw as Record<string, unknown>[]).map((q) => ({
        title: (q.title as string).trim(),
        description: (q.description as string).trim(),
        taskType: q.taskType as string,
        verificationType: q.verificationType as string,
        required: q.required as boolean,
        xpReward: q.xpReward as number,
        taskConfig:
          typeof q.taskConfig === "string" && q.taskConfig.trim() ? q.taskConfig.trim() : undefined,
        taskMeta: validateTaskMeta(q.taskMeta, "Quest", []),
      })),
    },
  };
}

export interface SubmissionInput {
  walletAddress: string;
  questId: string;
  evidenceUrl?: string;
  evidenceNote?: string;
}

/**
 * Validate quest evidence (Phase 3). At least a link or a note is
 * required; a link must be https. The server re-checks everything the
 * route needs (campaign, quest, join, status) after this.
 */
export function validateSubmissionInput(body: unknown): ValidationResult<SubmissionInput> {
  const errors: string[] = [];
  const b = (body ?? {}) as Record<string, unknown>;

  if (!isGnoAddress(b.walletAddress)) {
    errors.push("walletAddress must be a valid Gno address (g1...).");
  }
  if (!isNonEmptyString(b.questId) || (b.questId as string).trim().length > 100) {
    errors.push("questId is required.");
  }

  const url =
    typeof b.evidenceUrl === "string" && b.evidenceUrl.trim() ? b.evidenceUrl.trim() : undefined;
  const note =
    typeof b.evidenceNote === "string" && b.evidenceNote.trim() ? b.evidenceNote.trim() : undefined;

  if (url !== undefined && !HTTPS_URL_RE.test(url)) {
    errors.push("Evidence link must be an https:// URL.");
  }
  if (note !== undefined && note.length > 1000) {
    errors.push("Evidence note must be at most 1000 characters.");
  }

  // Evidence is fully optional: a quest is submitted by clicking
  // Verify, with no link and no note. The creator checks it by hand.

  if (errors.length > 0) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: [],
    value: {
      walletAddress: b.walletAddress as string,
      questId: (b.questId as string).trim(),
      evidenceUrl: url,
      evidenceNote: note,
    },
  };
}
