// Review queue (Phase 4).
// GET  /api/review?wallet=g1...   pending + recently decided
//      submissions on the campaigns this wallet created.
// POST /api/review  { walletAddress, submissionId, decision,
//      reason?, timestamp, nonce, signedDoc, signature }
//      -> 200 { submission, xpGranted, feeGnot, rewardEligible }.
// Decisions are authorized, never taken on a bare address: the
// caller must send the Adena signature for a 1 ugnot self-send
// whose memo carries the decision (lib/gno-sign.ts). The signed
// document is never broadcast; the server only checks it.
// Review rules (status machine, XP, raffle entry, audit log) live
// in lib/review.ts.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { readWallet } from "@/lib/hunter";
import { REVIEW_DECISIONS, verifyReviewSignature, type ReviewDecision, type SignedAminoDoc, type AminoSignature } from "@/lib/gno-sign";
import { applyReviewDecision, ReviewError } from "@/lib/review";

function noDb() {
  return NextResponse.json({ error: "Not available on this preview." }, { status: 503 });
}

function displayUsername(username: string | null): string | null {
  if (!username) return null;
  // Join auto-generates names like "hunter-a1b2c3d4". Those are not
  // real names, so the queue shows the short address instead until
  // the proofer picks a name.
  if (username.startsWith("hunter-")) return null;
  return username;
}

export async function GET(req: Request) {
  const db = getDb();
  if (!db) return noDb();
  const wallet = readWallet(new URL(req.url).searchParams.get("wallet") ?? "");
  if (!wallet) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  try {
    const campaigns = await db.campaign.findMany({
      where: { creator: { walletAddress: wallet } },
      select: { id: true },
    });
    const campaignIds = campaigns.map((c) => c.id);
    if (campaignIds.length === 0) {
      return NextResponse.json({ pending: [], decided: [] });
    }
    const include = {
      quest: { select: { id: true, title: true, xpReward: true, required: true } },
      user: { select: { walletAddress: true, username: true } },
      campaign: { select: { id: true, title: true, rewardToken: true, rewardPoolGnot: true } },
    } as const;
    const [pending, decided] = await Promise.all([
      db.submission.findMany({
        where: { campaignId: { in: campaignIds }, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } },
        orderBy: { createdAt: "asc" },
        include,
      }),
      db.submission.findMany({
        where: {
          campaignId: { in: campaignIds },
          status: { in: ["VERIFIED", "REWARD_ELIGIBLE", "REJECTED"] },
        },
        orderBy: { updatedAt: "desc" },
        take: 10,
        include,
      }),
    ]);
    const shape = (s: (typeof pending)[number]) => ({
      id: s.id,
      status: s.status,
      evidenceReference: s.evidenceReference,
      evidenceNote: s.evidenceNote,
      rejectionReason: s.rejectionReason,
      submittedAt: s.createdAt,
      updatedAt: s.updatedAt,
      quest: s.quest,
      proofer: {
        walletAddress: s.user.walletAddress,
        username: displayUsername(s.user.username),
      },
      campaign: s.campaign,
    });
    return NextResponse.json({ pending: pending.map(shape), decided: decided.map(shape) });
  } catch {
    return NextResponse.json({ error: "Failed to read the review queue." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const db = getDb();
  if (!db) return noDb();
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const wallet = readWallet(typeof body.walletAddress === "string" ? body.walletAddress : "");
  if (!wallet) {
    return NextResponse.json({ error: "walletAddress must be a valid Gno address (g1...)." }, { status: 400 });
  }
  const submissionId = typeof body.submissionId === "string" ? body.submissionId : "";
  if (!submissionId) {
    return NextResponse.json({ error: "submissionId is required." }, { status: 400 });
  }
  const decision = typeof body.decision === "string" ? body.decision : "";
  if (!REVIEW_DECISIONS.includes(decision as ReviewDecision)) {
    return NextResponse.json({ error: "decision must be review, approve, or reject." }, { status: 400 });
  }
  const reason = typeof body.reason === "string" ? body.reason : undefined;
  const timestamp = typeof body.timestamp === "number" ? body.timestamp : NaN;
  const nonce = typeof body.nonce === "string" ? body.nonce : "";
  const signedDoc = body.signedDoc as SignedAminoDoc | undefined;
  const signature = body.signature as AminoSignature | undefined;
  if (!signedDoc || typeof signedDoc !== "object" || !signature || typeof signature !== "object") {
    return NextResponse.json(
      { error: "A signed approval from your wallet is required. Connect Adena and sign it." },
      { status: 401 }
    );
  }

  try {
    const submission = await db.submission.findUnique({
      where: { id: submissionId },
      select: { id: true, campaignId: true },
    });
    if (!submission) {
      return NextResponse.json({ error: "That submission is gone." }, { status: 404 });
    }

    const checked = verifyReviewSignature({
      walletAddress: wallet,
      submissionId,
      decision: decision as ReviewDecision,
      timestamp,
      nonce,
      signedDoc,
      signature,
    });
    if (!checked.ok) {
      return NextResponse.json({ error: checked.error }, { status: 401 });
    }

    const result = await applyReviewDecision(db, {
      submissionId,
      decision: decision as ReviewDecision,
      reason,
      reviewerWallet: wallet,
    });
    return NextResponse.json({
      submission: { id: result.submissionId, status: result.status },
      xpGranted: result.xpGranted,
      feeGnot: result.feeGnot,
      rewardEligible: result.rewardEligible,
      prooferWallet: result.prooferWallet,
      questTitle: result.questTitle,
      campaignTitle: result.campaignTitle,
    });
  } catch (e) {
    if (e instanceof ReviewError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: "Failed to save the review decision." }, { status: 500 });
  }
}
