// GNOT unstake.
// POST /api/stake/unstake  { walletAddress, txHash } -> withdraw the full stake.
// Flexible withdraw: any time, no lockup. But unstaking within 7 days
// of staking costs a $3 worth of GNOT fee, converted at the live KuCoin
// GNOT-USDT price and taken out of the amount withdrawn. After 7 days
// the full amount comes back. If the price cannot be worked out at all,
// the unstake is refused honestly (503) instead of charging a guessed
// fee. The row stays as a record (status WITHDRAWN, amount 0, fee kept
// in unstakeFeeGnot) so the history is not lost.
// The unstake moves on-chain first: the wallet calls Unstake(feeUGNOT)
// on the Proofly realm in Adena, then posts the hash here. The server
// re-reads the tx and checks it (successful Unstake MsgCall, this
// wallet, fee arg within 1 GNOT of the fee worked out here) before
// updating the row. The fee recorded is the one the realm call
// carried, since that is what actually happened on-chain.

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getDb } from "@/lib/db";
import { readWallet } from "@/lib/hunter";
import { getGnotUsdPrice } from "@/lib/gnot-price";
import { checkRealmCall, normalizeGnoHash, waitForGnoTx } from "@/lib/gno-rpc";
import { toUgnot } from "@/lib/realm";
import {
  EARLY_UNSTAKE_DAYS,
  EARLY_UNSTAKE_FEE_USD,
  MAX_STAKE_GNOT,
  MIN_STAKE_GNOT,
  STAKE_APY_EXAMPLE,
  earlyUnstakeFeeNow,
  freeUnstakeAfter,
} from "@/lib/stake";

function noDb() {
  return NextResponse.json({ error: "Not available on this preview." }, { status: 503 });
}

export async function POST(req: Request) {
  const db = getDb();
  if (!db) return noDb();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const wallet = readWallet((body as Record<string, unknown> | null)?.walletAddress);
  if (!wallet) {
    return NextResponse.json(
      { error: "walletAddress must be a valid Gno address (g1...)." },
      { status: 400 }
    );
  }
  const txHash = normalizeGnoHash((body as Record<string, unknown> | null)?.txHash);
  if (!txHash) {
    return NextResponse.json(
      { error: "Unstake in Adena first, then send its transaction hash here." },
      { status: 400 }
    );
  }
  try {
    const existing = await db.stake.findUnique({ where: { walletAddress: wallet } });
    if (!existing || existing.status !== "ACTIVE" || existing.amount.toNumber() <= 0) {
      return NextResponse.json({ error: "Nothing staked right now." }, { status: 409 });
    }
    const price = await getGnotUsdPrice();
    const fee = earlyUnstakeFeeNow(existing.stakedAt, price?.usdPerGnot ?? null);
    if (fee === null) {
      return NextResponse.json(
        {
          error:
            "The GNOT price is not available right now, so the early unstake fee cannot be worked out. Try again in a minute.",
        },
        { status: 503 }
      );
    }
    const amount = existing.amount.toNumber();
    const expectedFeeGnot = fee.applies ? Math.min(fee.feeGnot, amount) : 0;

    const tx = await waitForGnoTx(txHash);
    if (!tx.ok) {
      return NextResponse.json({ error: tx.error ?? "That unstake could not be checked on-chain." }, { status: 409 });
    }
    const check = checkRealmCall(tx, {
      func: "Unstake",
      campaignId: "",
      caller: wallet,
    });
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 409 });
    }
    // The fee the realm call carried, in GNOT. It must match the fee
    // worked out here within 1 GNOT: the price can tick between the
    // wallet opening Adena and this check, but a wrong fee is refused.
    const paidFeeUgnot = Number(tx.args[0] ?? "NaN");
    if (!Number.isFinite(paidFeeUgnot) || Math.abs(paidFeeUgnot - toUgnot(expectedFeeGnot)) > 1_000_000) {
      return NextResponse.json(
        { error: "That unstake carries a different fee than the one worked out here. Check the fee and try again." },
        { status: 409 }
      );
    }
    const feeGnot = Math.round((paidFeeUgnot / 1_000_000) * 1e6) / 1e6;
    const returnedGnot = Math.round((amount - feeGnot) * 1e6) / 1e6;
    const row = await db.stake.update({
      where: { walletAddress: wallet },
      data: {
        amount: new Prisma.Decimal(0),
        status: "WITHDRAWN",
        unstakedAt: new Date(),
        unstakeFeeGnot: new Prisma.Decimal(feeGnot),
        unstakeTxHash: txHash,
      },
    });
    return NextResponse.json({
      stake: {
        walletAddress: row.walletAddress,
        staked: 0,
        status: row.status,
        feeWaived: false,
        raffleFeeGnot: 1,
        apyExample: STAKE_APY_EXAMPLE,
        minStakeGnot: MIN_STAKE_GNOT,
        maxStakeGnot: MAX_STAKE_GNOT,
        earlyUnstakeFeeUsd: EARLY_UNSTAKE_FEE_USD,
        earlyUnstakeDays: EARLY_UNSTAKE_DAYS,
        earlyUnstakeFeeGnot: null,
        earlyUnstakeApplies: null,
        freeUnstakeAfter: null,
        unstakeFeeGnot: feeGnot,
        returnedGnot,
        gnotPriceUsd: price?.usdPerGnot ?? null,
        gnotPriceSource: price?.source ?? null,
        gnotPriceFetchedAt: price?.fetchedAt ?? null,
        gnotPriceStale: price?.stale ?? null,
        stakedAt: row.stakedAt.toISOString(),
        unstakedAt: row.unstakedAt ? row.unstakedAt.toISOString() : null,
      },
      fee: {
        applies: fee.applies,
        feeGnot,
        feeUsd: fee.applies ? EARLY_UNSTAKE_FEE_USD : 0,
        stakedGnot: amount,
        returnedGnot,
        freeUnstakeAfter: freeUnstakeAfter(existing.stakedAt).toISOString(),
      },
    });
  } catch (e) {
    return NextResponse.json({ error: "Failed to unstake.", details: [String(e)] }, { status: 500 });
  }
}
