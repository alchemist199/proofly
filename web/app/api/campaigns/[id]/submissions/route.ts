// Quest submissions: one click per quest, no evidence form.
// GET  /api/campaigns/[id]/submissions?wallet=g1...   list this hunter's
//      submissions for the campaign.
// POST /api/campaigns/[id]/submissions  { walletAddress, questId } ->
//      201 (new) or 200 (resubmit).
// Rules: no join needed first (Join comes after all quests are
// verified); only ACTIVE campaigns take submissions; one submission per
// wallet + quest (unique constraint). A pending (SUBMITTED) submission
// can be replaced, and a REJECTED one can be verified again (it goes
// back to SUBMITTED). Once review starts (UNDER_REVIEW or later) it
// can't be changed here.
//
// AUTOMATIC quests whose task is an X follow are checked right here,
// on the Verify click: the proofer's stored X token asks X whether
// they follow the target. Followed means VERIFIED at once (same XP,
// raffle entry, and eligibility rules as a manual approval, via
// lib/review.ts). Not following means REJECTED with a plain reason,
// and the usual 30 second retry applies. AUTOMATIC Discord join
// quests are checked the same way: the proofer's stored Discord
// token asks Discord whether they are in the invited server.
// Member means VERIFIED at once, not a member means REJECTED.
// AUTOMATIC website-visit quests (task platform "link" or "other")
// are verified on the Verify click itself, with no external call:
// the user approved click-to-verify for website visits. Anything
// that cannot be proven (no X/Discord connected, the app unreachable,
// no credits on the X app) leaves the submission SUBMITTED for the
// creator to review, and the response says so in plain words.
// Nothing here ever fakes a check.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readWallet, getDbCampaign, getOrCreateHunter, resolveDbQuest } from "@/lib/hunter";
import { getActiveStakeAmount, isFeeWaived, raffleFeeGnotFor } from "@/lib/stake";
import { validateSubmissionInput } from "@/lib/validation";
import { applyAutoReject, applyAutoVerify, applyAutoVerifyVisit, applyAutoVerifyDiscord, applyAutoRejectDiscord, ReviewError } from "@/lib/review";
import {
  extractXHandle,
  getValidAccessToken,
  getXConfig,
  isFollowing,
  resolveXUserId,
  XApiError,
} from "@/lib/x";
import {
  extractDiscordInvite,
  getValidAccessToken as getDiscordValidAccessToken,
  getDiscordConfig,
  isGuildMember,
  resolveGuildId,
  DiscordApiError,
} from "@/lib/discord";
import type { PrismaClient } from "@prisma/client";

const SUBMISSION_SELECT = {
  id: true,
  questId: true,
  status: true,
  evidenceReference: true,
  evidenceNote: true,
  rejectionReason: true,
  createdAt: true,
  updatedAt: true,
} as const;

type AutoCheckInfo = {
  supported: boolean;
  xConnected?: boolean;
  discordConnected?: boolean;
  checked?: "following" | "not_following" | "visited" | "member" | "not_member";
  checkFailed?: boolean;
  reason?: string;
};

// Run the automatic check for one freshly filed submission. Returns
// null for MANUAL quests (nothing changes) and for the rare race where
// the submission was already decided by another request: the caller
// re-reads the row, which carries the true status.
// Website visits (task platform "link" or "other") are verified on
// the click itself, no external call. Discord joins go through the
// Discord membership check below. X follows go through the X check
// after that. Telegram AUTOMATIC quests have no checker yet and stay
// SUBMITTED for manual review.
async function runAutoCheck(
  db: PrismaClient,
  submission: { id: string },
  quest: { verificationType: string; taskConfig: unknown; taskMeta: unknown },
  walletAddress: string
): Promise<{ check: AutoCheckInfo; xpGranted?: number; rewardEligible?: boolean } | null> {
  if (quest.verificationType !== "AUTOMATIC") return null;
  const platform = (quest.taskMeta as { platform?: unknown } | null)?.platform;
  if (platform === "link" || platform === "other") {
    try {
      const result = await applyAutoVerifyVisit(db, submission.id);
      return {
        check: { supported: true, checked: "visited" },
        xpGranted: result.xpGranted,
        rewardEligible: result.rewardEligible,
      };
    } catch (e) {
      if (e instanceof ReviewError) return null;
      throw e;
    }
  }
  if (platform === "discord") {
    return runDiscordCheck(db, submission.id, quest, walletAddress);
  }
  const handle = extractXHandle(quest.taskConfig, quest.taskMeta);
  if (!handle) {
    return {
      check: {
        supported: false,
        reason: "Only X follows can be checked automatically for now. Your verification went to the creator.",
      },
    };
  }
  const cfg = getXConfig();
  if (!cfg) {
    return {
      check: {
        supported: true,
        xConnected: false,
        reason: "X sign-in is not set up on Proofly yet. Your verification went to the creator.",
      },
    };
  }
  let token;
  try {
    token = await getValidAccessToken(db, cfg, walletAddress);
  } catch {
    return {
      check: {
        supported: true,
        xConnected: true,
        checkFailed: true,
        reason: "We could not reach X right now. Your verification went to the creator.",
      },
    };
  }
  if (!token) {
    return {
      check: {
        supported: true,
        xConnected: false,
        reason: "Connect your X account in Settings and we will check the follow for you.",
      },
    };
  }
  try {
    const targetId = await resolveXUserId(db, handle, token.token);
    const check = await isFollowing(token.xUserId, targetId, token.token);
    if (check.following) {
      try {
        const result = await applyAutoVerify(db, submission.id, handle);
        return {
          check: { supported: true, xConnected: true, checked: "following" },
          xpGranted: result.xpGranted,
          rewardEligible: result.rewardEligible,
        };
      } catch (e) {
        if (e instanceof ReviewError) return null;
        throw e;
      }
    }
    const reason = check.capped
      ? `We checked your first ${check.scanned} follows on X and did not see @${handle}. Follow the account, then try again.`
      : `We did not see a follow for @${handle} on X. Follow the account, then try again.`;
    try {
      await applyAutoReject(db, submission.id, reason, handle);
    } catch (e) {
      if (e instanceof ReviewError) return null;
      throw e;
    }
    return { check: { supported: true, xConnected: true, checked: "not_following", reason } };
  } catch (e) {
    if (e instanceof XApiError && e.status === 404) {
      return {
        check: {
          supported: true,
          xConnected: true,
          checkFailed: true,
          reason: `We could not find @${handle} on X. Your verification went to the creator.`,
        },
      };
    }
    return {
      check: {
        supported: true,
        xConnected: true,
        checkFailed: true,
        reason: "We could not reach X right now. Your verification went to the creator.",
      },
    };
  }
}

// The Discord membership check: invite code -> guild id (cached),
// then the proofer's own guild list. Member means VERIFIED at once,
// not a member means REJECTED with a plain reason. Anything that
// cannot be proven (no invite link, no Discord connected, Discord
// unreachable, dead invite) leaves the submission SUBMITTED for the
// creator to review.
async function runDiscordCheck(
  db: PrismaClient,
  submissionId: string,
  quest: { taskConfig: unknown; taskMeta: unknown },
  walletAddress: string
): Promise<{ check: AutoCheckInfo; xpGranted?: number; rewardEligible?: boolean } | null> {
  const invite = extractDiscordInvite(quest.taskConfig, quest.taskMeta);
  if (!invite) {
    return {
      check: {
        supported: false,
        reason: "Only Discord joins with an invite link can be checked automatically. Your verification went to the creator.",
      },
    };
  }
  const cfg = getDiscordConfig();
  if (!cfg) {
    return {
      check: {
        supported: true,
        discordConnected: false,
        reason: "Discord sign-in is not set up on Proofly yet. Your verification went to the creator.",
      },
    };
  }
  let token;
  try {
    token = await getDiscordValidAccessToken(db, cfg, walletAddress);
  } catch {
    return {
      check: {
        supported: true,
        discordConnected: true,
        checkFailed: true,
        reason: "We could not reach Discord right now. Your verification went to the creator.",
      },
    };
  }
  if (!token) {
    return {
      check: {
        supported: true,
        discordConnected: false,
        reason: "Connect your Discord account in Settings and we will check the server membership for you.",
      },
    };
  }
  let guild;
  try {
    guild = await resolveGuildId(db, invite);
  } catch (e) {
    if (e instanceof DiscordApiError && e.status === 404) {
      return {
        check: {
          supported: true,
          discordConnected: true,
          checkFailed: true,
          reason: "We could not find that Discord invite. Your verification went to the creator.",
        },
      };
    }
    return {
      check: {
        supported: true,
        discordConnected: true,
        checkFailed: true,
        reason: "We could not reach Discord right now. Your verification went to the creator.",
      },
    };
  }
  try {
    const check = await isGuildMember(guild.guildId, token.token);
    if (check.member) {
      try {
        const result = await applyAutoVerifyDiscord(db, submissionId, guild.guildId);
        return {
          check: { supported: true, discordConnected: true, checked: "member" },
          xpGranted: result.xpGranted,
          rewardEligible: result.rewardEligible,
        };
      } catch (e) {
        if (e instanceof ReviewError) return null;
        throw e;
      }
    }
    const serverName = guild.guildName ? ` the ${guild.guildName} server` : " that Discord server";
    const reason = `We did not see you in${serverName}. Join the server, then try again.`;
    try {
      await applyAutoRejectDiscord(db, submissionId, reason, guild.guildId);
    } catch (e) {
      if (e instanceof ReviewError) return null;
      throw e;
    }
    return { check: { supported: true, discordConnected: true, checked: "not_member", reason } };
  } catch (e) {
    if (e instanceof ReviewError) return null;
    return {
      check: {
        supported: true,
        discordConnected: true,
        checkFailed: true,
        reason: "We could not reach Discord right now. Your verification went to the creator.",
      },
    };
  }
}

function noDb() {
  return NextResponse.json(
    { error: "Not available on this preview." },
    { status: 503 }
  );
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  if (!db) return noDb();
  const wallet = readWallet(new URL(req.url).searchParams.get("wallet") ?? "");
  if (!wallet) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  try {
    const campaign = await getDbCampaign(db, id);
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    const user = await db.user.findUnique({ where: { walletAddress: wallet }, select: { id: true } });
    if (!user) return NextResponse.json({ submissions: [] });
    const rows = await db.submission.findMany({
      where: { userId: user.id, campaignId: campaign.id },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        questId: true,
        status: true,
        evidenceReference: true,
        evidenceNote: true,
        rejectionReason: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return NextResponse.json({ submissions: rows });
  } catch {
    return NextResponse.json({ error: "Failed to read submissions." }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  if (!db) return noDb();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = validateSubmissionInput(body);
  if (!parsed.ok || !parsed.value) {
    return NextResponse.json({ error: "Invalid submission.", details: parsed.errors }, { status: 400 });
  }
  const v = parsed.value;
  try {
    const campaign = await getDbCampaign(db, id);
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    if (campaign.status !== "ACTIVE") {
      return NextResponse.json(
        { error: `This campaign is ${campaign.status.toLowerCase()}. Submissions are closed.` },
        { status: 409 }
      );
    }
    const quest = await resolveDbQuest(db, campaign.id, v.questId);
    if (!quest) {
      return NextResponse.json({ error: "Quest not found in this campaign." }, { status: 404 });
    }

    const user = await getOrCreateHunter(db, v.walletAddress);

    // The raffle fee that will apply to this wallet once the submission
    // is verified: 0 when at least 500 GNOT is staked, otherwise 1 GNOT
    // (see lib/stake.ts). Verification (Phase 4) must use this same
    // helper and record feeGnot 0 for waived wallets.
    const staked = await getActiveStakeAmount(db, v.walletAddress);
    const fee = { raffleFeeGnot: raffleFeeGnotFor(staked), feeWaived: isFeeWaived(staked) };

    // No join needed first: Join comes after every quest is verified,
    // so a hunter submits quests before ever joining.

    const existing = await db.submission.findUnique({
      where: {
        userId_campaignId_questId: { userId: user.id, campaignId: campaign.id, questId: quest.id },
      },
    });

    // A pending submission can be replaced, and a rejected one can be
    // verified again (it goes back to SUBMITTED). Once review starts
    // (UNDER_REVIEW) or the quest is decided verified, it can't be
    // changed here.
    if (existing && existing.status !== "SUBMITTED" && existing.status !== "REJECTED") {
      return NextResponse.json(
        { error: `This submission is ${existing.status.toLowerCase().replaceAll("_", " ")} and can't be changed.` },
        { status: 409 }
      );
    }

    const data = {
      evidenceReference: v.evidenceUrl ?? null,
      evidenceNote: v.evidenceNote ?? null,
      verificationMethod: quest.verificationType,
    };

    if (existing) {
      const updated = await db.submission.update({
        where: { id: existing.id },
        data: {
          ...data,
          // A rejected quest goes back to SUBMITTED so the creator
          // checks it again. A pending one just gets new evidence.
          ...(existing.status === "REJECTED" ? { status: "SUBMITTED" as const } : {}),
        },
        select: SUBMISSION_SELECT,
      });
      return autoCheckedResponse(db, updated, quest, v.walletAddress, true, fee, 200);
    }

    const created = await db.submission.create({
      data: {
        userId: user.id,
        campaignId: campaign.id,
        questId: quest.id,
        ...data,
        status: "SUBMITTED",
      },
      select: SUBMISSION_SELECT,
    });
    return autoCheckedResponse(db, created, quest, v.walletAddress, false, fee, 201);
  } catch (e) {
    return NextResponse.json({ error: "Failed to save submission.", details: [String(e)] }, { status: 500 });
  }
}

// Run the automatic check when the quest asks for it, then return the
// submission as it stands after the check: the row is re-read so the
// client sees the true final status (VERIFIED, REJECTED, or still
// SUBMITTED when the check could not run).
async function autoCheckedResponse(
  db: PrismaClient,
  row: { id: string },
  quest: { verificationType: string; taskConfig: unknown; taskMeta: unknown },
  walletAddress: string,
  resubmitted: boolean,
  fee: { raffleFeeGnot: number; feeWaived: boolean },
  statusCode: number
) {
  const auto = await runAutoCheck(db, row, quest, walletAddress);
  if (!auto) {
    return NextResponse.json({ submission: row, resubmitted, ...fee }, { status: statusCode });
  }
  const fresh =
    (await db.submission.findUnique({ where: { id: row.id }, select: SUBMISSION_SELECT })) ?? row;
  return NextResponse.json(
    {
      submission: fresh,
      resubmitted,
      ...fee,
      autoCheck: auto.check,
      ...(auto.xpGranted !== undefined ? { xpGranted: auto.xpGranted } : {}),
      ...(auto.rewardEligible !== undefined ? { rewardEligible: auto.rewardEligible } : {}),
    },
    { status: statusCode }
  );
}
