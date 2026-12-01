// GNOT stake rules. Single source of truth for every stake number on
// the site: the minimum, the example APY, the fee waiver, the early
// unstake fee, and the fee cap. Any route or component that needs a
// stake number imports it from here, never hardcodes its own copy.
//
// Staking moves real GNOT on-chain: Stake() holds it in the Proofly
// realm, Unstake() returns it. The database row mirrors the on-chain
// stake; the realm is the source of truth, and the server only updates
// the row after verifying the transaction on-chain.
// The APY is an EXAMPLE rate, not a promise and not a paid yield.
// Nothing accrues and nothing is paid out, because the yield
// (platform fees) is not distributed on-chain yet. The UI must say
// this in plain words and must never show an accrued or paid amount.
// Withdraw is flexible: any time, no lockup. But unstaking within
// 7 days of staking costs a $3 worth of GNOT fee, taken out of the
// amount withdrawn. After 7 days the full amount comes back.

import type { getDb } from "@/lib/db";

export type Db = NonNullable<ReturnType<typeof getDb>>;

// Minimum stake, in GNOT. Fixed number, not a dollar value (user order).
// A $20 worth minimum was proposed 2026-12-01 ~11:05 WIB and cancelled
// by the user minutes later (~11:06 WIB): the minimum stays 500 GNOT.
export const MIN_STAKE_GNOT = 500;

// Maximum stake, in GNOT. v1 has NO maximum: null means unlimited.
// The field exists on purpose so a cap can be added later by setting
// this one constant (user order 2026-12-01: max to be added later).
export const MAX_STAKE_GNOT: number | null = null;

// Example APY shown on the stake page. 7% (user order 2026-12-01:
// middle of the range). Example only, the rate can change. The yield
// comes from platform fees.
export const STAKE_APY_EXAMPLE = 0.07;

export const STAKE_APY_PERCENT = Math.round(STAKE_APY_EXAMPLE * 100);

// Early unstake fee (user order 2026-12-01 ~11:05 WIB). Unstaking
// within 7 days of staking costs $3 worth of GNOT, converted at the
// live KuCoin GNOT-USDT price (lib/gnot-price.ts). After 7 days the
// unstake is free. The fee is taken out of the amount withdrawn.
// This is the ONLY anti-abuse measure: the draw-time void rule
// (entries lost if you unstake before the draw) was REJECTED by the
// user 2026-12-01 ~11:06 WIB, so entries stay valid after unstake.
export const EARLY_UNSTAKE_FEE_USD = 3;
export const EARLY_UNSTAKE_DAYS = 7;
export const EARLY_UNSTAKE_WINDOW_MS = EARLY_UNSTAKE_DAYS * 24 * 60 * 60 * 1000;

// The realm caps the early unstake fee at 200 GNOT: however low the
// price falls, the fee never goes above this. The backend applies the
// same cap so the fee it quotes is always one the realm accepts.
export const UNSTAKE_FEE_CAP_GNOT = 200;

// $3 worth of GNOT at the given price, rounded UP to 6 decimals so the
// fee is never below $3, and capped at 200 GNOT. Returns null when no
// price is known: the caller must then say the price is unavailable
// instead of guessing.
export function earlyUnstakeFeeGnot(usdPerGnot: number | null): number | null {
  if (usdPerGnot === null || !Number.isFinite(usdPerGnot) || usdPerGnot <= 0) return null;
  return Math.min(
    Math.ceil((EARLY_UNSTAKE_FEE_USD / usdPerGnot) * 1e6) / 1e6,
    UNSTAKE_FEE_CAP_GNOT
  );
}

// The fee for unstaking this stake right now. { applies: false } once
// the stake is 7 days old. null when the price is unknown and the fee
// cannot be worked out.
export function earlyUnstakeFeeNow(
  stakedAt: Date,
  usdPerGnot: number | null
): { applies: boolean; feeGnot: number } | null {
  if (Date.now() - stakedAt.getTime() >= EARLY_UNSTAKE_WINDOW_MS) {
    return { applies: false, feeGnot: 0 };
  }
  const feeGnot = earlyUnstakeFeeGnot(usdPerGnot);
  if (feeGnot === null) return null;
  return { applies: true, feeGnot };
}

// When this stake can be withdrawn for free.
export function freeUnstakeAfter(stakedAt: Date): Date {
  return new Date(stakedAt.getTime() + EARLY_UNSTAKE_WINDOW_MS);
}

// The platform-wide raffle fee: 1 GNOT per entry, paid to Proofly.
export const RAFFLE_FEE_GNOT = 1;

export function isFeeWaived(stakedAmount: number): boolean {
  return stakedAmount >= MIN_STAKE_GNOT;
}

// The raffle fee that applies to this wallet: 0 when the wallet has
// at least 500 GNOT staked, otherwise 1 GNOT. Phase 4 (verification)
// must call this when it creates a RaffleEntry and store the result in
// feeGnot, so a waived wallet is recorded as fee 0, never as paid.
export function raffleFeeGnotFor(stakedAmount: number): number {
  return isFeeWaived(stakedAmount) ? 0 : RAFFLE_FEE_GNOT;
}

// Currently staked GNOT for a wallet: the ACTIVE row amount, else 0.
export async function getActiveStakeAmount(db: Db, walletAddress: string): Promise<number> {
  const row = await db.stake.findUnique({
    where: { walletAddress },
    select: { amount: true, status: true },
  });
  if (!row || row.status !== "ACTIVE") return 0;
  return row.amount.toNumber();
}

export function validateStakeAmount(
  amount: unknown,
  currentStaked: number
): { ok: true; value: number } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    errors.push("Amount must be a number above 0.");
    return { ok: false, errors };
  }
  const total = currentStaked + amount;
  if (total < MIN_STAKE_GNOT) {
    errors.push(`Stake at least ${MIN_STAKE_GNOT} GNOT in total.`);
  }
  if (MAX_STAKE_GNOT !== null && total > MAX_STAKE_GNOT) {
    errors.push(`Stake is capped at ${MAX_STAKE_GNOT} GNOT for now.`);
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: amount };
}
