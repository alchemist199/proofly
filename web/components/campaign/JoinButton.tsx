"use client";

// Join a campaign: one Participation row per wallet + campaign in
// Postgres, plus the 1 GNOT raffle fee paid on-chain. Clicking Join
// opens the Adena popup: the proofer approves a Join call to the
// Proofly realm (1 GNOT, or 0 when 500+ GNOT is staked), and the app
// posts the real transaction hash to the server, which re-checks it
// on-chain before recording the entry. The fee is 1 GNOT on every
// campaign, GNOT or EVM (Galxe model: the platform fee token is
// universal). EVM campaigns are registered in the realm at publish,
// so their Join works the same way. When this deployment has no
// database (the Vercel preview), the join is saved on this device
// instead and the button says so plainly. No popup is ever faked: if
// Adena is missing or too old to send a realm call, the button says so.
//
// After a successful join this dispatches a `questflow:joined` event so
// the quest checklist on the same page refreshes without a reload.

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWallet } from "@/components/wallet/WalletProvider";
import { doRealmCall } from "@/lib/adena";
import { addNotification } from "@/lib/notifications";
import { buildJoinCall, gaslessSpots } from "@/lib/realm";

const LS_KEY = "questflow-joined";

function readJoined(): string[] {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveLocalJoin(campaignId: string) {
  const list = readJoined();
  if (!list.includes(campaignId)) {
    list.push(campaignId);
    localStorage.setItem(LS_KEY, JSON.stringify(list));
  }
}

export default function JoinButton({
  campaignId,
  campaignTitle,
  status = "active",
  gasBudgetGnot = 0,
}: {
  campaignId: string;
  campaignTitle?: string;
  status?: string;
  gasBudgetGnot?: number;
}) {
  const { address, connect, installed } = useWallet();
  const [joined, setJoined] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feeWaived, setFeeWaived] = useState(false);
  const [gaslessRemaining, setGaslessRemaining] = useState<number | null>(null);
  // True when the user clicked Join while disconnected: join automatically
  // once the wallet connects, instead of making them click twice.
  const pendingJoin = useRef(false);

  const refresh = useCallback(async () => {
    setLocalOnly(false);
    if (!address) {
      setJoined(readJoined().includes(campaignId));
      setReady(true);
      return;
    }
    try {
      const res = await fetch(
        `/api/campaigns/${encodeURIComponent(campaignId)}/join?wallet=${encodeURIComponent(address)}`
      );
      if (res.status === 503) {
        const local = readJoined().includes(campaignId);
        setJoined(local);
        setLocalOnly(local);
      } else if (res.ok) {
        const data = (await res.json()) as {
          joined?: boolean;
          feeWaived?: boolean;
          gaslessRemaining?: number;
        };
        setJoined(!!data.joined);
        setFeeWaived(!!data.feeWaived);
        if (typeof data.gaslessRemaining === "number") setGaslessRemaining(data.gaslessRemaining);
      } else {
        setJoined(readJoined().includes(campaignId));
      }
    } catch {
      setJoined(readJoined().includes(campaignId));
    }
    setReady(true);
  }, [address, campaignId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The bell gets a note only when the join really happened.
  const notifyJoined = useCallback(() => {
    addNotification(address, {
      kind: "join",
      ref: `join:${campaignId}`,
      title: campaignTitle ? `You joined ${campaignTitle}` : "You joined a campaign",
      body: "You are in the draw. Good luck.",
    });
  }, [address, campaignId, campaignTitle]);

  const join = useCallback(async () => {
    setError(null);
    if (!address) {
      // No wallet yet. If Adena is not installed there is no connect
      // prompt to open, so say so right here under the button. Otherwise
      // open the Adena prompt; the join runs automatically once connected.
      if (!installed) {
        setError("Adena is not installed in this browser. Install it first, then join.");
        return;
      }
      pendingJoin.current = true;
      await connect();
      return;
    }
    setBusy(true);
    try {
      // The fee moves first: Adena shows the Join call (1 GNOT, or
      // nothing when the fee is waived) and the proofer approves it.
      // The server re-checks the transaction before recording the entry.
      const result = await doRealmCall(buildJoinCall(address, campaignId, feeWaived));
      if (!result.txHash) {
        setError("Adena ran the join but did not return its hash. Try again.");
        return;
      }
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletAddress: address, txHash: result.txHash }),
      });
      if (res.status === 503) {
        saveLocalJoin(campaignId);
        setJoined(true);
        setLocalOnly(true);
        notifyJoined();
        window.dispatchEvent(new CustomEvent("questflow:joined", { detail: { campaignId } }));
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        alreadyJoined?: boolean;
      };
      if (res.status === 409 && data.alreadyJoined) {
        setJoined(true);
        window.dispatchEvent(new CustomEvent("questflow:joined", { detail: { campaignId } }));
        return;
      }
      if (!res.ok) {
        setError(data.error ?? "Join failed. Try again.");
        return;
      }
      setJoined(true);
      notifyJoined();
      window.dispatchEvent(new CustomEvent("questflow:joined", { detail: { campaignId } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Join failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }, [address, campaignId, connect, installed, notifyJoined, feeWaived]);

  // The user clicked Join while disconnected and then connected: run the
  // join now instead of waiting for a second click.
  useEffect(() => {
    if (address && pendingJoin.current) {
      pendingJoin.current = false;
      void join();
    }
  }, [address, join]);

  if (!ready) return <Button disabled>Join campaign</Button>;

  if (status !== "active") {
    return (
      <div className="flex flex-col items-start gap-1">
        <Button disabled>
          <UserPlus /> Join campaign
        </Button>
        <span className="text-xs font-medium text-ink-soft">
          {status === "pending"
            ? "Pending review. Join opens once it is reviewed."
            : `This campaign is ${status}. Join is closed.`}
        </span>
      </div>
    );
  }

  if (joined) {
    return (
      <div className="flex flex-col items-start gap-1">
        <Button variant="outline" disabled>
          <Check /> Joined
        </Button>
        <span className="text-xs font-medium text-ink-soft">
          {localOnly ? "Saved on this device only." : "You're in. Good luck in the draw."}
        </span>
      </div>
    );
  }

  const spots = gaslessSpots(gasBudgetGnot);
  const gaslessLeft = gaslessRemaining ?? spots;
  return (
    <div className="flex flex-col items-start gap-1">
      <Button onClick={join} disabled={busy}>
        <UserPlus /> {busy ? "Joining…" : "Join campaign"}
      </Button>
      {error ? (
        <span className="text-xs font-medium text-rose-600">{error}</span>
      ) : (
        <>
          <span className="text-xs font-medium text-ink-soft">
            {address
              ? feeWaived
                ? "Raffle fee free, you staked 500 GNOT or more."
                : "1 GNOT raffle fee. Adena asks you to approve it when you join."
              : "Connect your wallet to join."}
          </span>
          {address && spots > 0 && gaslessLeft > 0 && (
            <span className="text-xs font-medium text-ink-soft">
              Gasless while the creator&apos;s budget lasts, it covers the first {spots} people
              {gaslessLeft < spots ? ` (${gaslessLeft} spots left)` : ""}.
            </span>
          )}
          {address && spots > 0 && gaslessLeft <= 0 && (
            <span className="text-xs font-medium text-ink-soft">
              The creator&apos;s gas budget is used up. You pay your own gas for this one.
            </span>
          )}
          {address && spots <= 0 && (
            <span className="text-xs font-medium text-ink-soft">You pay your own gas for this one.</span>
          )}
        </>
      )}
    </div>
  );
}

export function getJoinedCampaignIds(): string[] {
  if (typeof window === "undefined") return [];
  return readJoined();
}
