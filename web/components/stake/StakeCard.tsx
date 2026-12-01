"use client";

// Stake card: current stake, stake input, unstake, fee waiver
// status, and the example APY. Reads and writes /api/stake.
// Staking moves real GNOT on-chain: the stake is held by the Proofly
// realm, and unstaking returns it minus the early fee when one applies.
// No accrued or paid reward is ever shown, because the yield is not
// distributed on-chain yet.

import { useCallback, useEffect, useState } from "react";
import { Coins } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import ConnectWallet from "@/components/wallet/ConnectWallet";
import { doRealmCall } from "@/lib/adena";
import { buildStakeCall, buildUnstakeCall, toUgnot } from "@/lib/realm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MIN_STAKE_GNOT, STAKE_APY_PERCENT } from "@/lib/stake";

interface StakeState {
  staked: number;
  status: string;
  feeWaived: boolean;
  raffleFeeGnot: number;
  maxStakeGnot: number | null;
  stakedAt: string | null;
  earlyUnstakeFeeUsd: number;
  earlyUnstakeDays: number;
  earlyUnstakeFeeGnot: number | null;
  earlyUnstakeApplies: boolean | null;
  freeUnstakeAfter: string | null;
  gnotPriceUsd: number | null;
}

export default function StakeCard() {
  const { address } = useWallet();
  const [stake, setStake] = useState<StakeState | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      const res = await fetch(`/api/stake?wallet=${encodeURIComponent(address)}`);
      if (res.ok) setStake(await res.json());
    } catch {
      // Offline: keep the current state, don't crash the page.
    }
  }, [address]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function submitStake() {
    if (!address) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setMessage("Enter an amount above 0.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      // The GNOT moves first: Adena shows the Stake call and the user
      // approves it. The server re-checks the transaction before
      // recording the stake.
      const result = await doRealmCall(buildStakeCall(address, toUgnot(value)));
      if (!result.txHash) {
        setMessage("Adena staked but did not return a transaction hash. Try again.");
        return;
      }
      const res = await fetch("/api/stake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletAddress: address, amount: value, txHash: result.txHash }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage((data.details as string[] | undefined)?.join(" ") ?? data.error ?? "Staking failed.");
        return;
      }
      setStake(data.stake);
      setAmount("");
      setMessage(`Staked. You now have ${data.stake.staked} GNOT staked.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Staking failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitUnstake() {
    if (!address) return;
    const feeGnot = stake?.earlyUnstakeFeeGnot;
    if (stake?.earlyUnstakeApplies && (feeGnot === null || feeGnot === undefined)) {
      setMessage("The live GNOT price is not available, so the early unstake fee cannot be worked out. Try again in a moment.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      // The unstake moves first: Adena shows the Unstake call with the
      // fee, and the user approves it. The server re-checks the
      // transaction before recording the withdrawal.
      const result = await doRealmCall(
        buildUnstakeCall(address, toUgnot(feeGnot ?? 0))
      );
      if (!result.txHash) {
        setMessage("Adena unstaked but did not return a transaction hash. Try again.");
        return;
      }
      const res = await fetch("/api/stake/unstake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletAddress: address, txHash: result.txHash }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error ?? "Unstaking failed.");
        return;
      }
      setStake(data.stake);
      const fee = data.fee as { applies?: boolean; feeGnot?: number; returnedGnot?: number } | undefined;
      if (fee?.applies) {
        setMessage(
          `Unstaked. A $${stake?.earlyUnstakeFeeUsd ?? 3} early fee of ${fee.feeGnot} GNOT was taken, so ${fee.returnedGnot} GNOT came back.`
        );
      } else {
        setMessage("Unstaked. No fee, the full amount came back.");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Unstaking failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!address) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Coins className="size-5 text-orange-600" /> Your stake
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-ink-soft">Connect your wallet to stake GNOT.</p>
          <ConnectWallet />
        </CardContent>
      </Card>
    );
  }

  const staked = stake?.staked ?? 0;
  const feeWaived = stake?.feeWaived ?? false;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Coins className="size-5 text-orange-600" /> Your stake
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-display text-4xl">{staked} GNOT</p>
            <p className="mt-1 text-sm text-ink-soft">
              {feeWaived
                ? "Raffle fee free on every campaign."
                : `Stake ${MIN_STAKE_GNOT} GNOT to make the raffle fee free.`}
            </p>
          </div>
          <div className="text-right">
            <p className="font-display text-2xl">{STAKE_APY_PERCENT}% APY</p>
            <p className="text-sm text-ink-soft">Example rate, it can change.</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="stake-amount" className="text-sm font-bold">
            Amount (GNOT)
          </label>
          <input
            id="stake-amount"
            type="number"
            min={1}
            step="any"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={`${MIN_STAKE_GNOT}`}
            className="w-36 rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold"
          />
          <button
            type="button"
            onClick={() => void submitStake()}
            disabled={busy}
            className="rounded-lg border-2 border-ink bg-orange-500 px-4 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] disabled:opacity-50"
          >
            {busy ? "Working…" : "Stake"}
          </button>
          <button
            type="button"
            onClick={() => void submitUnstake()}
            disabled={busy || staked <= 0}
            className="rounded-lg border-2 border-ink bg-white px-4 py-2 text-sm font-bold disabled:opacity-50"
          >
            Unstake
          </button>
        </div>

        {stake?.maxStakeGnot !== null && stake?.maxStakeGnot !== undefined && (
          <p className="text-sm text-ink-soft">Maximum stake: {stake.maxStakeGnot} GNOT.</p>
        )}
        {staked > 0 && stake?.earlyUnstakeApplies === true && (
          <p className="text-sm font-bold">
            {`Unstaking now costs about ${stake.earlyUnstakeFeeGnot} GNOT ($${stake.earlyUnstakeFeeUsd}). Free after ${stake.freeUnstakeAfter ? new Date(stake.freeUnstakeAfter).toLocaleDateString() : ""}.`}
          </p>
        )}
        {staked > 0 && stake?.earlyUnstakeApplies === false && (
          <p className="text-sm text-ink-soft">Unstaking is free now. You staked more than 7 days ago.</p>
        )}
        <p className="text-sm text-ink-soft">
          Take it out any time. No lockup, but unstaking within 7 days costs a $3 fee.
        </p>
        {message && <p className="text-sm font-bold">{message}</p>}
      </CardContent>
    </Card>
  );
}
