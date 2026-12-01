// Review decisions (Phase 4).
//
// One function, applyReviewDecision, runs every approve / reject /
// start-review. It is the only place a submission changes status
// after it was filed, so the rules live here and nowhere else:
//
// - Only the campaign creator can decide. The route checks the Adena
//   signature first (lib/gno-sign.ts proves the caller owns the
//   wallet); this file checks the wallet IS the campaign creator.
// - "review" (start looking) moves SUBMITTED to UNDER_REVIEW. A
//   submission that is already UNDER_REVIEW stays there, no error.
// - "approve" moves SUBMITTED or UNDER_REVIEW to VERIFIED, grants the
//   quest XP to the proofer, and creates the raffle entry for that
//   wallet and campaign. The fee recorded on the entry comes from
//   lib/stake.ts: 0 when the proofer has 500 or more GNOT staked,
//   1 otherwise. The fee is RECORDED, not collected: no GNOT moves
//   anywhere in this phase, and the UI must never say it was paid.
//   Approving an already decided submission is a 409, never a second
//   XP grant.
// - "reject" moves SUBMITTED or UNDER_REVIEW to REJECTED and stores
//   the reason. A reason is required (1 to 500 characters).
// - Every decision writes an AuditLog row: who decided, which
//   submission, what they chose, and when.
// - After an approval, the reward check runs: when every REQUIRED
//   quest of the campaign has a VERIFIED (or already eligible)
//   submission from this proofer, all of their VERIFIED submissions
//   for the campaign become REWARD_ELIGIBLE, which means they finished
//   everything required and can take part in the draw (Phase 5).
//   XP is granted once, at VERIFIED, never again on this flip.
//   Optional quests never block eligibility. A campaign with no
//   required quests makes any verified proofer eligible at once.
//
// Nothing here is automatic except the X follow check, the Discord
// server-membership check, and the website-visit check: an AUTOMATIC
// quest whose task is an X follow is decided by applyAutoVerify /
// applyAutoReject (same transactions, audit action marked automatic),
// after the submissions route proves the follow on X; an AUTOMATIC
// Discord join quest is decided by applyAutoVerifyDiscord /
// applyAutoRejectDiscord after the submissions route proves the
// membership on Discord; an AUTOMATIC website-visit quest (task
// platform "link" or "other") is verified on the Verify click itself
// by applyAutoVerifyVisit, with no external call. Every other quest
// is still checked by a human in the review queue. The reasons are
// in NOTES.md (Phase 4 entry).

import type { Prisma, SubmissionStatus } from "@prisma/client";
import { getActiveStakeAmount, raffleFeeGnotFor, type Db } from "./stake";
import type { ReviewDecision } from "./gno-sign";

export class ReviewError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ApplyReviewInput {
  submissionId: string;
  decision: ReviewDecision;
  reason?: string;
  reviewerWallet: string;
}

export interface ApplyReviewResult {
  submissionId: string;
  status: SubmissionStatus;
  xpGranted: number;
  feeGnot: number | null;
  rewardEligible: boolean;
  prooferWallet: string;
  questTitle: string;
  campaignTitle: string;
}

const DECIDED: SubmissionStatus[] = ["VERIFIED", "REWARD_ELIGIBLE", "CLAIMED", "REJECTED"];

// The submission shape every decision works with: quest, campaign with
// its creator, and the proofer.
type ReviewableSubmission = Prisma.SubmissionGetPayload<{
  include: { quest: true; campaign: { include: { creator: true } }; user: true };
}>;

// The approve transaction, shared by the manual queue (actor: the
// creator, audit "submission.approved") and the automatic X check
// (actor: the proofer who clicked Verify, audit
// "submission.auto_verified"). One body, so the XP-once rule, the
// raffle-entry upsert, and the REWARD_ELIGIBLE flip can never drift
// between the two paths. reviewerId is the human creator for manual
// decisions and null for automatic ones.
async function approveTx(
  tx: Prisma.TransactionClient,
  submission: ReviewableSubmission,
  opts: { reviewerId: string | null; actorId: string; auditAction: string; extraMeta?: Record<string, unknown> }
): Promise<{ updated: { id: string; status: SubmissionStatus }; xpGranted: number; feeGnot: number; rewardEligible: boolean }> {
  const now = new Date();
  const updated = await tx.submission.update({
    where: { id: submission.id },
    data: { status: "VERIFIED", reviewerId: opts.reviewerId, verifiedAt: now },
  });

  // XP is granted once, here, at VERIFIED. Never again on the
  // REWARD_ELIGIBLE flip below.
  const xpGranted = submission.quest.xpReward;
  if (xpGranted > 0) {
    await tx.user.update({
      where: { id: submission.userId },
      data: { xp: { increment: xpGranted } },
    });
  }

  // First raffle entry for this wallet and campaign. One per
  // wallet and campaign: a second approval for another quest in
  // the same campaign finds the row and leaves it alone.
  const staked = await getActiveStakeAmount(tx as unknown as Db, submission.user.walletAddress);
  const feeGnot = raffleFeeGnotFor(staked);
  await tx.raffleEntry.upsert({
    where: { userId_campaignId: { userId: submission.userId, campaignId: submission.campaignId } },
    update: {},
    create: {
      userId: submission.userId,
      campaignId: submission.campaignId,
      feeGnot,
      feeTxHash: null,
    },
  });

  await tx.auditLog.create({
    data: {
      actorId: opts.actorId,
      action: opts.auditAction,
      entityType: "Submission",
      entityId: submission.id,
      metadata: {
        decision: "approve",
        campaignId: submission.campaignId,
        questId: submission.questId,
        prooferWallet: submission.user.walletAddress,
        xpGranted,
        feeGnot,
        ...(opts.extraMeta ?? {}),
      },
    },
  });

  // Reward check: every required quest verified means this proofer
  // finished the campaign. Flip their VERIFIED submissions for
  // this campaign to REWARD_ELIGIBLE. Optional quests never block
  // it; zero required quests means any verified quest is enough.
  const requiredQuests = await tx.quest.findMany({
    where: { campaignId: submission.campaignId, required: true },
    select: { id: true },
  });
  const requiredIds = requiredQuests.map((q) => q.id);
  const verified = await tx.submission.findMany({
    where: {
      userId: submission.userId,
      campaignId: submission.campaignId,
      status: { in: ["VERIFIED", "REWARD_ELIGIBLE"] },
    },
    select: { questId: true },
  });
  const verifiedQuestIds = new Set(verified.map((s) => s.questId));
  const allRequiredDone = requiredIds.every((id) => verifiedQuestIds.has(id));

  if (allRequiredDone) {
    await tx.submission.updateMany({
      where: {
        userId: submission.userId,
        campaignId: submission.campaignId,
        status: "VERIFIED",
      },
      data: { status: "REWARD_ELIGIBLE" },
    });
  }

  return { updated, xpGranted, feeGnot, rewardEligible: allRequiredDone };
}

// The reject transaction, shared the same way. Manual rejects need a
// human reason; automatic rejects carry the plain-words reason the X
// check produced.
async function rejectTx(
  tx: Prisma.TransactionClient,
  submission: ReviewableSubmission,
  opts: { reviewerId: string | null; actorId: string; reason: string; auditAction: string; extraMeta?: Record<string, unknown> }
): Promise<{ id: string; status: SubmissionStatus }> {
  const updated = await tx.submission.update({
    where: { id: submission.id },
    data: { status: "REJECTED", reviewerId: opts.reviewerId, rejectionReason: opts.reason },
  });
  await tx.auditLog.create({
    data: {
      actorId: opts.actorId,
      action: opts.auditAction,
      entityType: "Submission",
      entityId: submission.id,
      metadata: {
        decision: "reject",
        reason: opts.reason,
        campaignId: submission.campaignId,
        questId: submission.questId,
        prooferWallet: submission.user.walletAddress,
        ...(opts.extraMeta ?? {}),
      },
    },
  });
  return updated;
}

function toResult(
  submission: ReviewableSubmission,
  status: SubmissionStatus,
  xpGranted: number,
  feeGnot: number | null,
  rewardEligible: boolean
): ApplyReviewResult {
  return {
    submissionId: submission.id,
    status,
    xpGranted,
    feeGnot,
    rewardEligible,
    prooferWallet: submission.user.walletAddress,
    questTitle: submission.quest.title,
    campaignTitle: submission.campaign.title,
  };
}

export async function applyReviewDecision(
  db: Db,
  input: ApplyReviewInput
): Promise<ApplyReviewResult> {
  const { submissionId, decision, reviewerWallet } = input;
  const reason = (input.reason ?? "").trim();

  if (decision === "reject" && (reason.length < 1 || reason.length > 500)) {
    throw new ReviewError(400, "Write a short reason for the rejection, under 500 characters.");
  }

  const submission = await db.submission.findUnique({
    where: { id: submissionId },
    include: {
      quest: true,
      campaign: { include: { creator: true } },
      user: true,
    },
  });
  if (!submission) {
    throw new ReviewError(404, "That submission is gone.");
  }
  if (submission.campaign.creator.walletAddress !== reviewerWallet) {
    throw new ReviewError(403, "Only the creator of this quest can review it.");
  }

  const reviewer = submission.campaign.creator;

  if (decision === "review") {
    if (submission.status === "UNDER_REVIEW") {
      return {
        submissionId: submission.id,
        status: submission.status,
        xpGranted: 0,
        feeGnot: null,
        rewardEligible: false,
        prooferWallet: submission.user.walletAddress,
        questTitle: submission.quest.title,
        campaignTitle: submission.campaign.title,
      };
    }
    if (submission.status !== "SUBMITTED") {
      throw new ReviewError(409, "This submission is already decided.");
    }
    const updated = await db.$transaction(async (tx: Prisma.TransactionClient) => {
      const s = await tx.submission.update({
        where: { id: submission.id },
        data: { status: "UNDER_REVIEW", reviewerId: reviewer.id },
      });
      await tx.auditLog.create({
        data: {
          actorId: reviewer.id,
          action: "submission.review_started",
          entityType: "Submission",
          entityId: submission.id,
          metadata: {
            decision: "review",
            campaignId: submission.campaignId,
            questId: submission.questId,
            prooferWallet: submission.user.walletAddress,
          },
        },
      });
      return s;
    });
    return {
      submissionId: updated.id,
      status: updated.status,
      xpGranted: 0,
      feeGnot: null,
      rewardEligible: false,
      prooferWallet: submission.user.walletAddress,
      questTitle: submission.quest.title,
      campaignTitle: submission.campaign.title,
    };
  }

  if (decision === "reject") {
    if (DECIDED.includes(submission.status)) {
      throw new ReviewError(409, "This submission is already decided.");
    }
    if (submission.status !== "SUBMITTED" && submission.status !== "UNDER_REVIEW") {
      throw new ReviewError(409, "This submission is already decided.");
    }
    const updated = await db.$transaction((tx: Prisma.TransactionClient) =>
      rejectTx(tx, submission, {
        reviewerId: reviewer.id,
        actorId: reviewer.id,
        reason,
        auditAction: "submission.rejected",
      })
    );
    return toResult(submission, updated.status, 0, null, false);
  }

  // decision === "approve"
  if (DECIDED.includes(submission.status)) {
    throw new ReviewError(409, "This submission is already decided.");
  }
  if (submission.status !== "SUBMITTED" && submission.status !== "UNDER_REVIEW") {
    throw new ReviewError(409, "This submission is already decided.");
  }

  const result = await db.$transaction((tx: Prisma.TransactionClient) =>
    approveTx(tx, submission, {
      reviewerId: reviewer.id,
      actorId: reviewer.id,
      auditAction: "submission.approved",
    })
  );

  return toResult(
    submission,
    // The approval may have flipped this submission itself to
    // REWARD_ELIGIBLE in the same transaction. Report the status
    // the proofer actually ends up with.
    result.rewardEligible ? "REWARD_ELIGIBLE" : result.updated.status,
    result.xpGranted,
    result.feeGnot,
    result.rewardEligible
  );
}

// --- Automatic decisions (X follow check) ---
//
// The same approve/reject transactions as the manual queue, with the
// actor recorded as the proofer who clicked Verify and the audit action
// marked automatic. The caller (the submissions route) has already
// proven the follow on X, or proven it is missing; this file only
// moves the submission, grants XP once, and flips eligibility, exactly
// like a manual approval would.
//
// --- Automatic decision (website visit) ---
//
// The same approve transaction, no external call: the user approved
// click-to-verify for website visits, so the Verify click itself is
// the check. Audit action marked automatic, extraMeta via "visit".

export async function applyAutoVerifyVisit(
  db: Db,
  submissionId: string
): Promise<ApplyReviewResult> {
  const submission = await loadSubmission(db, submissionId);
  if (DECIDED.includes(submission.status)) {
    throw new ReviewError(409, "This submission is already decided.");
  }
  if (submission.status !== "SUBMITTED" && submission.status !== "UNDER_REVIEW") {
    throw new ReviewError(409, "This submission is already decided.");
  }
  const result = await db.$transaction((tx: Prisma.TransactionClient) =>
    approveTx(tx, submission, {
      reviewerId: null,
      actorId: submission.userId,
      auditAction: "submission.auto_verified",
      extraMeta: { via: "visit" },
    })
  );
  return toResult(
    submission,
    result.rewardEligible ? "REWARD_ELIGIBLE" : result.updated.status,
    result.xpGranted,
    result.feeGnot,
    result.rewardEligible
  );
}

export async function applyAutoVerify(
  db: Db,
  submissionId: string,
  xHandle: string
): Promise<ApplyReviewResult> {
  const submission = await loadSubmission(db, submissionId);
  if (DECIDED.includes(submission.status)) {
    throw new ReviewError(409, "This submission is already decided.");
  }
  if (submission.status !== "SUBMITTED" && submission.status !== "UNDER_REVIEW") {
    throw new ReviewError(409, "This submission is already decided.");
  }
  const result = await db.$transaction((tx: Prisma.TransactionClient) =>
    approveTx(tx, submission, {
      reviewerId: null,
      actorId: submission.userId,
      auditAction: "submission.auto_verified",
      extraMeta: { via: "x", xHandle },
    })
  );
  return toResult(
    submission,
    result.rewardEligible ? "REWARD_ELIGIBLE" : result.updated.status,
    result.xpGranted,
    result.feeGnot,
    result.rewardEligible
  );
}

export async function applyAutoReject(
  db: Db,
  submissionId: string,
  reason: string,
  xHandle: string
): Promise<ApplyReviewResult> {
  const submission = await loadSubmission(db, submissionId);
  if (DECIDED.includes(submission.status)) {
    throw new ReviewError(409, "This submission is already decided.");
  }
  if (submission.status !== "SUBMITTED" && submission.status !== "UNDER_REVIEW") {
    throw new ReviewError(409, "This submission is already decided.");
  }
  const updated = await db.$transaction((tx: Prisma.TransactionClient) =>
    rejectTx(tx, submission, {
      reviewerId: null,
      actorId: submission.userId,
      reason,
      auditAction: "submission.auto_rejected",
      extraMeta: { via: "x", xHandle },
    })
  );
  return toResult(submission, updated.status, 0, null, false);
}

// --- Automatic decisions (Discord server join) ---
//
// The same approve/reject transactions, with the actor recorded as
// the proofer who clicked Verify and the audit action marked
// automatic. The caller (the submissions route) has already proven
// the membership on Discord, or proven it is missing; this file
// only moves the submission, grants XP once, and flips eligibility,
// exactly like a manual approval would.

export async function applyAutoVerifyDiscord(
  db: Db,
  submissionId: string,
  guildId: string
): Promise<ApplyReviewResult> {
  const submission = await loadSubmission(db, submissionId);
  if (DECIDED.includes(submission.status)) {
    throw new ReviewError(409, "This submission is already decided.");
  }
  if (submission.status !== "SUBMITTED" && submission.status !== "UNDER_REVIEW") {
    throw new ReviewError(409, "This submission is already decided.");
  }
  const result = await db.$transaction((tx: Prisma.TransactionClient) =>
    approveTx(tx, submission, {
      reviewerId: null,
      actorId: submission.userId,
      auditAction: "submission.auto_verified",
      extraMeta: { via: "discord", guildId },
    })
  );
  return toResult(
    submission,
    result.rewardEligible ? "REWARD_ELIGIBLE" : result.updated.status,
    result.xpGranted,
    result.feeGnot,
    result.rewardEligible
  );
}

export async function applyAutoRejectDiscord(
  db: Db,
  submissionId: string,
  reason: string,
  guildId: string
): Promise<ApplyReviewResult> {
  const submission = await loadSubmission(db, submissionId);
  if (DECIDED.includes(submission.status)) {
    throw new ReviewError(409, "This submission is already decided.");
  }
  if (submission.status !== "SUBMITTED" && submission.status !== "UNDER_REVIEW") {
    throw new ReviewError(409, "This submission is already decided.");
  }
  const updated = await db.$transaction((tx: Prisma.TransactionClient) =>
    rejectTx(tx, submission, {
      reviewerId: null,
      actorId: submission.userId,
      reason,
      auditAction: "submission.auto_rejected",
      extraMeta: { via: "discord", guildId },
    })
  );
  return toResult(submission, updated.status, 0, null, false);
}

async function loadSubmission(db: Db, submissionId: string): Promise<ReviewableSubmission> {
  const submission = await db.submission.findUnique({
    where: { id: submissionId },
    include: {
      quest: true,
      campaign: { include: { creator: true } },
      user: true,
    },
  });
  if (!submission) {
    throw new ReviewError(404, "That submission is gone.");
  }
  return submission;
}
