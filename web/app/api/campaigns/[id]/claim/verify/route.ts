// Verify a USDC/USDT payout on-chain (anyone can submit the hash).
// POST /api/campaigns/[id]/claim/verify  { txHash } -> 200 { claim, status }
// The payout is sent by the platform owner from their own wallet; the
// backend never holds the platform key, it only checks the transfer.
// Expected values come from the claim row itself (winner address,
// amount, token, network), never from the request body: the hash is
// the only thing submitted. The transfer is verified from its receipt
// (see lib/evm-verify.ts): the token's Transfer log must move the exact
// amount from the platform wallet to the winner. Only then does the
// claim turn PAID, with the real hash stored. A reused hash (already
// on another claim) is refused.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { toDbCampaignId } from "@/lib/hunter";
import {
  networkForChainId,
  toBaseUnits,
  tokenAddressFor,
  verifyErc20Transfer,
} from "@/lib/evm-verify";
import { PLATFORM_EVM_ADDRESS } from "@/lib/realm";

function noDb() {
  return NextResponse.json({ error: "Not available on this preview." }, { status: 503 });
}

function asHash(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const h = v.trim().toLowerCase().replace(/^0x/, "");
  return /^[0-9a-f]{64}$/.test(h) ? h : null;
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
  const txHash = asHash((body as Record<string, unknown> | null)?.txHash);
  if (!txHash) {
    return NextResponse.json(
      { error: "Send the payout transaction hash." },
      { status: 400 }
    );
  }
  try {
    const campaign = await db.campaign.findUnique({
      where: { id: toDbCampaignId(id) },
      select: { id: true, title: true, rewardToken: true },
    });
    if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    const reused = await db.claim.findUnique({
      where: { transactionHash: txHash },
      select: { id: true, status: true },
    });
    if (reused) {
      return NextResponse.json(
        { error: "That payout was already recorded on another claim.", claimId: reused.id, status: reused.status },
        { status: 409 }
      );
    }
    const pending = await db.claim.findMany({
      where: { campaignId: campaign.id, status: "PENDING" },
      select: {
        id: true,
        rewardAmountGnot: true,
        payoutEvmAddress: true,
        payoutToken: true,
        payoutChainId: true,
      },
    });
    const payable = pending.filter(
      (c) => c.payoutEvmAddress && c.payoutToken && c.payoutChainId !== null
    );
    if (payable.length === 0) {
      return NextResponse.json(
        { error: "No payout is waiting for this campaign right now." },
        { status: 409 }
      );
    }
    let lastDetail = "";
    let lastCode = "";
    for (const claim of payable) {
      const chainId = claim.payoutChainId as number;
      const net = networkForChainId(chainId);
      const token = tokenAddressFor(chainId, claim.payoutToken as "USDC" | "USDT");
      const amountRaw = toBaseUnits(claim.rewardAmountGnot.toNumber(), 6);
      if (!net || !token || amountRaw === null) continue;
      const result = await verifyErc20Transfer(net.rpcUrl, {
        txHash,
        token,
        expectedFrom: PLATFORM_EVM_ADDRESS,
        expectedTo: claim.payoutEvmAddress as string,
        expectedAmountRaw: amountRaw,
      });
      if (!result.ok) {
        lastDetail = result.detail;
        lastCode = result.code;
        continue;
      }
      const updated = await db.claim.update({
        where: { id: claim.id },
        data: { status: "PAID", transactionHash: txHash },
        select: { id: true, status: true, transactionHash: true },
      });
      return NextResponse.json({
        claimId: updated.id,
        status: updated.status,
        transactionHash: updated.transactionHash,
        message: "Paid. The transfer is on-chain.",
      });
    }
    const plain: Record<string, string> = {
      NOT_MINED: "That payout is not on-chain yet. Wait a moment and try again.",
      REVERTED: "That payout failed on-chain. Nothing it tried to do went through.",
      NO_TRANSFER_LOG: "That transaction holds no transfer from the token contract.",
      MISMATCH: "That transfer does not match any payout waiting for this campaign.",
      UNCONFIRMED: "That payout is still confirming. Wait a moment and try again.",
    };
    return NextResponse.json(
      { error: plain[lastCode] ?? "That transfer does not match any payout waiting for this campaign.", detail: lastDetail },
      { status: 409 }
    );
  } catch (e) {
    return NextResponse.json({ error: "Failed to check the payout.", details: [String(e)] }, { status: 500 });
  }
}
