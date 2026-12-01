// Stake page: stake GNOT, skip the raffle fee, earn an example APY.
// The explainer copy below renders on the server so it is in the page
// HTML. The interactive card (StakeCard) loads the wallet state after
// connect. Staking moves real GNOT on-chain: the stake is held by the
// Proofly realm, and unstaking returns it minus the early fee when one
// applies. The page says so in plain words.
//
// Fee rule (user order 2026-12-01 ~11:05 WIB): unstaking within 7 days
// of staking costs $3 worth of GNOT at the live KuCoin price, taken out
// of the amount withdrawn. After 7 days the full amount comes back.
// The minimum stays 500 GNOT flat (the $20 worth idea was proposed and
// cancelled by the user the same day). The draw-time void rule was
// REJECTED by the user, so entries stay valid after unstake.
// The explainer sentence used to show the fee amount in GNOT and the
// "full amount comes back" line; the user ordered that part deleted
// 2026-12-01 ~11:15 WIB, so the page now only says a $3 fee applies.
// The fee itself still applies in the backend and the StakeCard warning.
//
// The explainer copy renders on the server so it is in the page
// HTML. The interactive card (StakeCard) loads the wallet state after
// connect. Staking moves real GNOT on-chain: the stake is held by the
// Proofly realm, and unstaking returns it minus the early fee when one
// applies. The page says so in plain words.
// The explainer sits behind a Suspense boundary (same pattern as
// explore/page.tsx) so it stays dynamic under the Next 16
// cacheComponents model.

import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import TopNav from "@/components/layout/TopNav";
import StakeCard from "@/components/stake/StakeCard";
import { Card, CardContent } from "@/components/ui/card";
import {
  EARLY_UNSTAKE_DAYS,
  EARLY_UNSTAKE_FEE_USD,
  MIN_STAKE_GNOT,
  STAKE_APY_PERCENT,
} from "@/lib/stake";

async function StakeExplainer() {
  await connection();
  const feeLine = `Take it out any time. There is no lockup. But if you unstake within ${EARLY_UNSTAKE_DAYS} days of staking, a $${EARLY_UNSTAKE_FEE_USD} fee applies.`;

  return (
    <>
      <p className="mt-4 max-w-2xl text-sm leading-relaxed text-ink-soft">
        {`Stake at least ${MIN_STAKE_GNOT} GNOT and the 1 GNOT raffle fee is free on every campaign. The example rate is ${STAKE_APY_PERCENT}% APY. That number is an example, the rate can change, and the yield comes from platform fees. Unstake within ${EARLY_UNSTAKE_DAYS} days and a $${EARLY_UNSTAKE_FEE_USD} fee applies.`}
      </p>

      <div className="mt-5">
        <StakeCard />
      </div>

      <Card className="mt-5">
        <CardContent className="space-y-2 p-4 text-sm leading-relaxed text-ink-soft">
          <p>
            <span className="font-bold text-ink">How it works. </span>
            {`Stake ${MIN_STAKE_GNOT} GNOT or more and you never pay the raffle fee.`}
          </p>
          <p>
            <span className="font-bold text-ink">Take it out any time. </span>
            {feeLine}
          </p>
          <p>
            <span className="font-bold text-ink">One honest note. </span>
            Your stake is held on-chain by the Proofly realm. No reward is paid out yet, the APY is an
            example rate, and the yield comes from platform fees. The dollar figures here use the KuCoin
            GNOT price as a reference, since testnet GNOT itself has no market price.
          </p>
          <p>
            <Link href="/explore" className="font-bold text-orange-700 hover:underline">
              Browse quests →
            </Link>
          </p>
        </CardContent>
      </Card>
    </>
  );
}

export default function StakePage() {
  return (
    <div>
      <TopNav title="Stake" subtitle="Stake GNOT, skip the raffle fee" />
      <Suspense fallback={<p className="mt-4 text-sm text-ink-soft">Loading stake info…</p>}>
        <StakeExplainer />
      </Suspense>
    </div>
  );
}
