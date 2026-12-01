// GNOT stake.
// GET  /api/stake?wallet=g1...  -> current stake for the wallet.
// POST /api/stake  { walletAddress, amount, txHash } -> stake (or top up).
// Rules: total staked after this call must be at least 500 GNOT
// (MIN_STAKE_GNOT). No maximum in v1 (MAX_STAKE_GNOT is null, see
// lib/stake.ts). The stake moves on-chain first: the wallet calls
// Stake() on the Proofly realm in Adena (sending the amount being
// added), then posts the hash here. The server re-reads the tx from
// the Onyx RPC and checks it (successful Stake MsgCall, this wallet,
// sent is exactly the amount added) before updating the row.

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getDb } from "@/lib/db";
import { readWallet, getOrCreateHunter } from "@/lib/hunter";
import {
  EARLY_UNSTAKE_DAYS,
  EARLY_UNSTAKE_FEE_USD,
  MAX_STAKE_GNOT,
  MIN_STAKE_GNOT,
  STAKE_APY_EXAMPLE,
  earlyUnstakeFeeGnot,
  earlyUnstakeFeeNow,
  freeUnstakeAfter,
  isFeeWaived,
  raffleFeeGnotFor,
  validateStakeAmount,
} from "@/lib/stake";
import { getGnotUsdPrice, type GnotPrice } from "@/lib/gnot-price";
import { checkRealmCall, normalizeGnoHash, waitForGnoTx } from "@/lib/gno-rpc";
import { toUgnot } from "@/lib/realm";

function noDb() {
  return NextResponse.json({ error: "Not available on this preview." }, { status: 503 });
}

function stakeShape(
  row: {
    walletAddress: string;
    amount: { toNumber(): number };
    status: string;
    stakedAt: Date;
    unstakedAt: Date | null;
    unstakeFeeGnot?: { toNumber(): number } | null;
  },
  price: GnotPrice | null
) {
  const staked = row.status === "ACTIVE" ? row.amount.toNumber() : 0;
  const fee = row.status === "ACTIVE" ? earlyUnstakeFeeNow(row.stakedAt, price?.usdPerGnot ?? null) : null;
  return {
    walletAddress: row.walletAddress,
    staked,
    status: row.status,
    feeWaived: isFeeWaived(staked),
    raffleFeeGnot: raffleFeeGnotFor(staked),
    apyExample: STAKE_APY_EXAMPLE,
    minStakeGnot: MIN_STAKE_GNOT,
    maxStakeGnot: MAX_STAKE_GNOT,
    earlyUnstakeFeeUsd: EARLY_UNSTAKE_FEE_USD,
    earlyUnstakeDays: EARLY_UNSTAKE_DAYS,
    earlyUnstakeFeeGnot: fee === null ? null : fee.feeGnot,
    earlyUnstakeApplies: fee === null ? null : fee.applies,
    freeUnstakeAfter:
      row.status === "ACTIVE" ? freeUnstakeAfter(row.stakedAt).toISOString() : null,
    unstakeFeeGnot: row.unstakeFeeGnot ? row.unstakeFeeGnot.toNumber() : null,
    gnotPriceUsd: price?.usdPerGnot ?? null,
    gnotPriceSource: price?.source ?? null,
    gnotPriceFetchedAt: price?.fetchedAt ?? null,
    gnotPriceStale: price?.stale ?? null,
    stakedAt: row.stakedAt.toISOString(),
    unstakedAt: row.unstakedAt ? row.unstakedAt.toISOString() : null,
  };
}

export async function GET(req: Request) {
  const db = getDb();
  if (!db) return noDb();
  const wallet = readWallet(new URL(req.url).searchParams.get("wallet") ?? "");
  if (!wallet) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  try {
    const row = await db.stake.findUnique({ where: { walletAddress: wallet } });
    const price = await getGnotUsdPrice();
    if (!row) {
      return NextResponse.json({
        walletAddress: wallet,
        staked: 0,
        status: "NONE",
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
        unstakeFeeGnot: null,
        gnotPriceUsd: price?.usdPerGnot ?? null,
        gnotPriceSource: price?.source ?? null,
        gnotPriceFetchedAt: price?.fetchedAt ?? null,
        gnotPriceStale: price?.stale ?? null,
        stakedAt: null,
        unstakedAt: null,
      });
    }
    return NextResponse.json(stakeShape(row, price));
  } catch {
    return NextResponse.json({ error: "Failed to read stake." }, { status: 500 });
  }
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
  try {
    const existing = await db.stake.findUnique({ where: { walletAddress: wallet } });
    const current = existing && existing.status === "ACTIVE" ? existing.amount.toNumber() : 0;
    const parsed = validateStakeAmount((body as Record<string, unknown> | null)?.amount, current);
    if (!parsed.ok) {
      return NextResponse.json({ error: "Invalid stake.", details: parsed.errors }, { status: 400 });
    }
    const txHash = normalizeGnoHash((body as Record<string, unknown> | null)?.txHash);
    if (!txHash) {
      return NextResponse.json(
        { error: "Stake in Adena first, then send its transaction hash here." },
        { status: 400 }
      );
    }
    const tx = await waitForGnoTx(txHash);
    if (!tx.ok) {
      return NextResponse.json({ error: tx.error ?? "That stake could not be checked on-chain." }, { status: 409 });
    }
    // The realm holds the stake, so the call has no campaign id: check
    // the func, the caller, and the exact amount sent instead.
    const check = checkRealmCall(tx, {
      func: "Stake",
      campaignId: "",
      caller: wallet,
      sentUgnot: toUgnot(parsed.value),
    });
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 409 });
    }

    await getOrCreateHunter(db, wallet);

    const total = current + parsed.value;
    const price = await getGnotUsdPrice();
    const row = await db.stake.upsert({
      where: { walletAddress: wallet },
      create: {
        walletAddress: wallet,
        amount: new Prisma.Decimal(total),
        status: "ACTIVE",
        stakedAt: new Date(),
        unstakedAt: null,
        stakeTxHash: txHash,
      },
      update: {
        amount: new Prisma.Decimal(total),
        status: "ACTIVE",
        stakedAt: existing && existing.status === "ACTIVE" ? existing.stakedAt : new Date(),
        unstakedAt: null,
        stakeTxHash: txHash,
      },
    });
    return NextResponse.json({ stake: stakeShape(row, price) }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: "Failed to stake.", details: [String(e)] }, { status: 500 });
  }
}
