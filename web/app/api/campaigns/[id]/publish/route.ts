// Publish API (pay-to-publish, real money).
// POST /api/campaigns/[id]/publish   DRAFT -> ACTIVE, PENDING_REVIEW -> ACTIVE.
// The owner's rule: once the creator pays the deposit + fee (100 pool +
// 15 fee, 115 total on the USDC path), the quest goes live right away.
// There is no admin review step and nobody waits for one. PENDING_REVIEW
// is accepted here only so campaigns stuck in the old flow can go live.
//
// The payment moves FIRST, in the creator's wallet, and this route
// verifies it on-chain BEFORE flipping anything to ACTIVE:
//   - GNOT leg: one Adena Deposit call to the Proofly realm. The tx is
//     re-read from the Onyx RPC and checked: successful MsgCall to the
//     realm, func Deposit, this campaign id, caller is the creator,
//     sent = pool + fee + gas, args carry the same amounts.
//   - EVM legs: ERC-20 transfers to the platform wallet, verified from
//     the receipt's Transfer log (see lib/evm-verify.ts): pool transfer
//     and $15 fee transfer, exact raw amounts, testnet only.
// A hash that is missing, failed, for another campaign, or for the
// wrong amount is refused with a plain-words error and the campaign
// stays a draft. One exception: a GNOT-only campaign with no hash
// whose Deposit already sits in the realm with matching details
// recovers from the realm render instead of charging twice (the fee
// itself is not printed in the render, so that path trusts the
// Deposit carried the row's fee; see the recovery branch below).
// A reused hash (already stored on another campaign)
// is refused the same way, so one payment cannot publish two quests.
// A campaign that is already ACTIVE answers 200 as a no-op.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { toDbCampaignId } from "@/lib/hunter";
import { checkRealmCall, normalizeGnoHash, parseRealmCampaign, readRealmCampaign, waitForGnoTx } from "@/lib/gno-rpc";
import {
  isTestnetChainId,
  networkForChainId,
  toBaseUnits,
  tokenAddressFor,
  verifyErc20Transfer,
} from "@/lib/evm-verify";
import { PLATFORM_EVM_ADDRESS, REALM_PKGPATH, toUgnot } from "@/lib/realm";

function noDb() {
  return NextResponse.json(
    { error: "Not available on this preview." },
    { status: 503 }
  );
}

interface PublishProof {
  gnotTxHash?: unknown;
  evmDepositTxHash?: unknown;
  evmFeeTxHash?: unknown;
  evmChainId?: unknown;
  evmAddress?: unknown;
  evmFeeToken?: unknown;
}

// EVM hashes only: 64 hex chars (with or without 0x). GNO hashes go
// through normalizeGnoHash in lib/gno-rpc.ts (Adena reports base64).
function asHash(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const h = v.trim().toLowerCase().replace(/^0x/, "");
  return /^[0-9a-f]{64}$/.test(h) ? h : null;
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  if (!db) return noDb();
  const { id } = await params;
  let proof: PublishProof = {};
  try {
    proof = (await req.json()) as PublishProof;
  } catch {
    proof = {};
  }
  try {
    const dbId = toDbCampaignId(id);
    const existing = await db.campaign.findUnique({
      where: { id: dbId },
      select: {
        id: true,
        status: true,
        title: true,
        endDate: true,
        rewardPoolGnot: true,
        rewardToken: true,
        winnerCount: true,
        gasBudgetGnot: true,
        platformFeeMethod: true,
        platformFeeUsd: true,
        platformFeeGnot: true,
        creatorId: true,
        creator: { select: { walletAddress: true } },
        quests: { select: { id: true, required: true } },
      },
    });
    if (!existing) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    if (existing.status === "ACTIVE") {
      return NextResponse.json({
        campaign: { id: existing.id, title: existing.title, status: "ACTIVE" },
        alreadyLive: true,
      });
    }
    if (existing.status !== "DRAFT" && existing.status !== "PENDING_REVIEW") {
      return NextResponse.json(
        { error: `Only a draft or a pending campaign can go live (this campaign is ${existing.status}).` },
        { status: 409 }
      );
    }
    if (existing.quests.length < 1) {
      return NextResponse.json({ error: "A campaign needs at least one quest before it goes live." }, { status: 409 });
    }
    if (!existing.quests.some((q) => q.required)) {
      return NextResponse.json({ error: "At least one quest must be required before it goes live." }, { status: 409 });
    }
    if (existing.endDate.getTime() <= Date.now()) {
      return NextResponse.json({ error: "End date must be in the future before it goes live." }, { status: 409 });
    }
    if (existing.rewardToken !== "WHITELIST" && Number(existing.rewardPoolGnot) <= 0) {
      return NextResponse.json({ error: "Reward pool must be more than 0 before it goes live." }, { status: 409 });
    }

    const pool = Number(existing.rewardPoolGnot);
    const gas = Number(existing.gasBudgetGnot);
    const feeMethod = existing.platformFeeMethod ?? "GNOT";
    const feeUsd = 15;
    // The GNOT fee: a flat 15 GNOT (1 GNOT counted as $1, no live
    // price). The stored amount wins when the row has one, so a
    // draft saved under the old $12.50 price model still pays what
    // the form showed it. The paid fee is always checked exactly.
    const feeGnot: number | null =
      existing.platformFeeGnot !== null ? Number(existing.platformFeeGnot) : feeMethod === "GNOT" ? 15 : null;

    const gnotTxHash = normalizeGnoHash(proof.gnotTxHash);
    const evmDepositTxHash = asHash(proof.evmDepositTxHash);
    const evmFeeTxHash = asHash(proof.evmFeeTxHash);
    const evmChainId =
      typeof proof.evmChainId === "number" && Number.isInteger(proof.evmChainId)
        ? proof.evmChainId
        : null;
    const evmAddress =
      typeof proof.evmAddress === "string" && /^0x[0-9a-fA-F]{40}$/.test(proof.evmAddress)
        ? proof.evmAddress.toLowerCase()
        : null;

    const needsGnotPool = existing.rewardToken === "GNOT" && pool > 0;
    const needsGnotFee = feeMethod === "GNOT";
    const poolUgnot = needsGnotPool ? toUgnot(pool) : 0;
    const feeUgnot = needsGnotFee && feeGnot !== null ? toUgnot(feeGnot) : 0;
    const gasUgnot = toUgnot(gas);
    const gnotTotal = poolUgnot + feeUgnot + gasUgnot;
    const needsGnotLeg = gnotTotal > 0;
    const needsEvmPool = existing.rewardToken === "USDC" || existing.rewardToken === "USDT";
    const needsEvmFee = feeMethod === "STABLE";

    // No hash at all, GNOT-only campaign: the Deposit may already be
    // on-chain with the hash lost (the client once threw "did not
    // return its hash" on a base64 hash AFTER the tx landed, and a
    // retry then hit "campaign already exists" in the realm). Before
    // refusing, check the realm itself: a render whose creator, pool,
    // winner count, and end all match this row is on-chain proof the
    // Deposit ran, so the campaign goes live without paying twice.
    // The render does not print the fee, so this path trusts that the
    // Deposit carried the row's fee (the realm only stores a campaign
    // when the exact pool + fee + gas arrived together); a hand-made
    // call with a zero fee would look the same. The normal path, with
    // a hash, still checks the fee exactly. Recovery never applies
    // when an EVM leg is needed: those transfers need their hashes.
    let recoveredFromRealm = false;
    if (needsGnotLeg && !gnotTxHash && !needsEvmPool && !needsEvmFee) {
      const rendered = await readRealmCampaign(existing.id);
      const parsed = parseRealmCampaign(rendered);
      const endUnix = Math.floor(existing.endDate.getTime() / 1000);
      if (
        parsed &&
        parsed.creator === existing.creator.walletAddress &&
        parsed.poolUgnot === poolUgnot &&
        parsed.winnerCount === existing.winnerCount &&
        parsed.endUnix === endUnix
      ) {
        recoveredFromRealm = true;
      } else {
        return NextResponse.json(
          { error: "Pay the deposit and the fee in Adena first, then publish. Nothing was paid yet." },
          { status: 400 }
        );
      }
    }
    if ((needsEvmPool || needsEvmFee) && !evmDepositTxHash && !evmFeeTxHash && !gnotTxHash) {
      return NextResponse.json(
        { error: "Pay the deposit and the fee from your EVM wallet first, then publish. Nothing was paid yet." },
        { status: 400 }
      );
    }

    // ---- GNOT leg: verify the Deposit tx on Onyx ----
    // Skipped when the realm render already proved the Deposit
    // (recoveredFromRealm above): there is no hash left to check.
    if (needsGnotLeg && !recoveredFromRealm) {
      if (!gnotTxHash) {
        return NextResponse.json(
          { error: "The GNOT deposit is missing. Pay it in Adena first, then publish." },
          { status: 400 }
        );
      }
      const reused = await db.campaign.findFirst({
        where: { OR: [{ depositTxHash: gnotTxHash }, { feeTxHash: gnotTxHash }] },
        select: { id: true },
      });
      if (reused && reused.id !== existing.id) {
        return NextResponse.json(
          { error: "That deposit was already used to publish another quest. One payment publishes one quest." },
          { status: 409 }
        );
      }
      const tx = await waitForGnoTx(gnotTxHash);
      if (!tx.ok) {
        return NextResponse.json({ error: tx.error ?? "That deposit could not be checked on-chain." }, { status: 409 });
      }
      const endUnix = Math.floor(existing.endDate.getTime() / 1000);
      const check = checkRealmCall(tx, {
        func: "Deposit",
        campaignId: existing.id,
        caller: existing.creator.walletAddress,
        sentUgnot: gnotTotal,
        extraArgs: [String(poolUgnot), String(feeUgnot), String(gasUgnot), String(existing.winnerCount), String(endUnix)],
      });
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 409 });
    }

    // ---- EVM legs: verify each transfer from its receipt ----
    let evmChain: number | null = null;
    const verifyOneEvm = async (
      txHash: string | null,
      token: "USDC" | "USDT",
      amount: number,
      what: string
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!txHash) return { ok: false, error: `The ${what} payment is missing. Pay it from your EVM wallet first, then publish.` };
      if (!evmChainId || !isTestnetChainId(evmChainId)) {
        return { ok: false, error: "Payments only run on Base Sepolia or Ethereum Sepolia. Pick a testnet network, then pay again." };
      }
      if (!evmAddress) {
        return { ok: false, error: "The paying EVM wallet is missing. Connect it and pay again." };
      }
      const net = networkForChainId(evmChainId);
      const tokenAddress = tokenAddressFor(evmChainId, token);
      const amountRaw = toBaseUnits(amount, 6);
      if (!net || !tokenAddress || amountRaw === null) {
        return { ok: false, error: `The ${what} payment cannot be checked on that network.` };
      }
      const reused = await db.campaign.findFirst({
        where: { OR: [{ depositTxHash: txHash }, { feeTxHash: txHash }] },
        select: { id: true },
      });
      if (reused && reused.id !== existing.id) {
        return { ok: false, error: "That payment was already used to publish another quest. One payment publishes one quest." };
      }
      const result = await verifyErc20Transfer(net.rpcUrl, {
        txHash,
        token: tokenAddress,
        expectedFrom: evmAddress,
        expectedTo: PLATFORM_EVM_ADDRESS,
        expectedAmountRaw: amountRaw,
      });
      if (!result.ok) {
        const plain: Record<string, string> = {
          NOT_MINED: "That payment is not on-chain yet. Wait a moment and try publishing again.",
          REVERTED: "That payment failed on-chain. Nothing it tried to do went through.",
          NO_TRANSFER_LOG: "That transaction holds no transfer from the token contract.",
          MISMATCH: `That transfer does not match this quest: ${result.detail}`,
          UNCONFIRMED: "That payment is still confirming. Wait a moment and try publishing again.",
        };
        return { ok: false, error: plain[result.code] ?? result.detail };
      }
      evmChain = evmChainId;
      return { ok: true };
    };
    if (needsEvmPool) {
      const r = await verifyOneEvm(
        evmDepositTxHash,
        existing.rewardToken as "USDC" | "USDT",
        pool,
        "reward pool"
      );
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
    }
    if (needsEvmFee) {
      const feeToken: "USDC" | "USDT" =
        existing.rewardToken === "USDC" || existing.rewardToken === "USDT"
          ? (existing.rewardToken as "USDC" | "USDT")
          : "USDC";
      const r = await verifyOneEvm(evmFeeTxHash, feeToken, 15, "platform fee");
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
    }

    const from = existing.status;
    const campaign = await db.$transaction(async (tx) => {
      const updated = await tx.campaign.update({
        where: { id: existing.id },
        data: {
          status: "ACTIVE",
          evmChainId: evmChain,
          depositTxHash: gnotTxHash ?? evmDepositTxHash ?? undefined,
          feeTxHash: evmFeeTxHash ?? undefined,
        },
        select: {
          id: true,
          title: true,
          status: true,
          category: true,
          rewardPoolGnot: true,
          raffleFeeGnot: true,
          gasBudgetGnot: true,
          startDate: true,
          endDate: true,
          evmChainId: true,
          depositTxHash: true,
          feeTxHash: true,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: existing.creatorId,
          action: "campaign.publish",
          entityType: "Campaign",
          entityId: existing.id,
          metadata: {
            title: existing.title,
            from,
            to: "ACTIVE",
            realm: REALM_PKGPATH,
            gnotTxHash: gnotTxHash ?? null,
            recoveredFromRealm,
            evmDepositTxHash: evmDepositTxHash ?? null,
            evmFeeTxHash: evmFeeTxHash ?? null,
            evmChainId: evmChain,
          },
        },
      });
      return updated;
    });

    return NextResponse.json({ campaign });
  } catch (e) {
    return NextResponse.json({ error: "Failed to publish campaign.", details: [String(e)] }, { status: 500 });
  }
}
