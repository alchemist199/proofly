// Minimum reward pool check, server only (2026-12-01, user order;
// GNOT minimum changed to 100 GNOT on 2026-12-01, user order).
// A GNOT pool needs at least 100 GNOT, counted in GNOT. A USDC/USDT
// pool needs at least $100, 1:1. Whitelist has no pool and is
// exempt. No live price is needed for this check anymore.

import { poolMinimumStatus, type RewardToken } from "@/lib/validation";

export async function checkPoolMinimum(
  pool: number,
  token: RewardToken
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (token === "WHITELIST") return { ok: true };
  const status = poolMinimumStatus(pool, token, null);
  if (status === "below-minimum") {
    return {
      ok: false,
      status: 400,
      error:
        token === "GNOT"
          ? "Reward pool must be at least 100 GNOT per quest."
          : "Reward pool must be at least $100 per quest.",
    };
  }
  return { ok: true };
}
