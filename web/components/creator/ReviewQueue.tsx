"use client";

// Review queue for creators (Phase 4).
//
// Lists every submission waiting for a decision on this creator's
// campaigns, and lets them approve or reject it. Approving grants the
// quest XP to the proofer and creates their raffle entry; rejecting
// needs a short reason the proofer can see. Every decision is signed
// in Adena first: a 1 ugnot transfer to yourself, nothing sent, it
// only proves the decision comes from the creator's wallet. The
// server checks the signature and never broadcasts the signed paper.
//
// Plain text statuses only, no badges. Human copy, no internal words.

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@/components/wallet/WalletProvider";
import { humanizeAdenaError, signReviewDecision } from "@/lib/adena";
import { shortAddr } from "@/lib/seed";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ReviewDecision } from "@/lib/review-memo";

interface QueueItem {
  id: string;
  status: string;
  evidenceReference: string | null;
  evidenceNote: string | null;
  rejectionReason: string | null;
  submittedAt: string;
  updatedAt: string;
  quest: { id: string; title: string; xpReward: number; required: boolean };
  proofer: { walletAddress: string; username: string | null };
  campaign: { id: string; title: string; rewardToken: string; rewardPoolGnot: number | string };
}

const STATUS_TEXT: Record<string, string> = {
  SUBMITTED: "Waiting for review",
  UNDER_REVIEW: "You are looking at this one",
  VERIFIED: "Verified",
  REWARD_ELIGIBLE: "Verified, can join the draw",
  REJECTED: "Rejected",
};

function statusText(status: string): string {
  return STATUS_TEXT[status] ?? status.toLowerCase().replaceAll("_", " ");
}

function prooferName(item: QueueItem): string {
  return item.proofer.username ?? shortAddr(item.proofer.walletAddress);
}

export default function ReviewQueue() {
  const { address, installed, connect, connecting } = useWallet();
  const [pending, setPending] = useState<QueueItem[]>([]);
  const [decided, setDecided] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [noDb, setNoDb] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const refresh = useCallback(async () => {
    if (!address) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/review?wallet=${encodeURIComponent(address)}`);
      if (res.status === 503) {
        setNoDb(true);
        setPending([]);
        setDecided([]);
        return;
      }
      setNoDb(false);
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Could not load the review queue.");
        return;
      }
      const data = (await res.json()) as { pending?: QueueItem[]; decided?: QueueItem[] };
      setPending(data.pending ?? []);
      setDecided(data.decided ?? []);
    } catch {
      setError("Could not load the review queue. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function decide(item: QueueItem, decision: ReviewDecision, reason?: string) {
    if (!address) return;
    setError(null);
    setNotice(null);
    setBusyId(item.id);
    try {
      let sig;
      try {
        sig = await signReviewDecision(address, decision, item.id);
      } catch (e) {
        setError(humanizeAdenaError(e));
        return;
      }
      const res = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          walletAddress: address,
          submissionId: item.id,
          decision,
          reason,
          ...sig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        xpGranted?: number;
        rewardEligible?: boolean;
      };
      if (!res.ok) {
        setError(data.error ?? "Could not save that decision.");
        return;
      }
      if (decision === "approve") {
        const name = prooferName(item);
        setNotice(
          `Approved. ${data.xpGranted ?? item.quest.xpReward} XP went to ${name}.` +
            (data.rewardEligible
              ? ` ${name} finished every required quest, so they can join the draw.`
              : "")
        );
      } else if (decision === "reject") {
        setNotice("Rejected. The reason is saved and the proofer can see it.");
      } else {
        setNotice("You are looking at this one now. Approve or reject it when you are ready.");
      }
      setRejectFor(null);
      setRejectReason("");
      await refresh();
    } catch {
      setError("Could not save that decision. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  function renderItem(item: QueueItem, isPending: boolean) {
    const isRejecting = rejectFor === item.id;
    const busy = busyId === item.id;
    const evidenceIsLink =
      !!item.evidenceReference && /^https?:\/\//i.test(item.evidenceReference);
    return (
      <div key={item.id} className="rounded-lg border border-ink-line bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-bold">
              {item.campaign.title} · {item.quest.title}
            </p>
            <p className="mt-1 text-sm text-ink-soft">
              {prooferName(item)} · {item.quest.xpReward} XP
              {item.quest.required ? " · required" : " · optional"} ·{" "}
              {new Date(item.submittedAt).toLocaleString()}
            </p>
          </div>
          <p className="text-sm font-bold">{statusText(item.status)}</p>
        </div>

        {item.evidenceReference && (
          <p className="mt-2 text-sm">
            {evidenceIsLink ? (
              <a
                href={item.evidenceReference}
                target="_blank"
                rel="noreferrer"
                className="font-bold text-orange-700 hover:underline"
              >
                Open evidence
              </a>
            ) : (
              <span className="break-words">{item.evidenceReference}</span>
            )}
          </p>
        )}
        {item.evidenceNote && (
          <p className="mt-1 text-sm text-ink-soft break-words">{item.evidenceNote}</p>
        )}
        {item.status === "REJECTED" && item.rejectionReason && (
          <p className="mt-2 text-sm">
            <span className="font-bold">Reason: </span>
            {item.rejectionReason}
          </p>
        )}

        {isPending && (
          <div className="mt-3">
            {isRejecting ? (
              <div>
                <label htmlFor={`reject-${item.id}`} className="text-sm font-bold">
                  Why are you rejecting this?
                </label>
                <textarea
                  id={`reject-${item.id}`}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  maxLength={500}
                  rows={3}
                  placeholder="Tell the proofer what was wrong, so they can fix it."
                  className="mt-1 w-full rounded-md border border-ink-line bg-white px-3 py-2 text-sm"
                />
                <p className="mt-1 text-xs text-ink-soft">{rejectReason.length}/500</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="dark"
                    disabled={busy || rejectReason.trim().length < 1}
                    onClick={() => decide(item, "reject", rejectReason.trim())}
                  >
                    {busy ? "Saving…" : "Confirm rejection"}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setRejectFor(null);
                      setRejectReason("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {item.status === "SUBMITTED" && (
                  <Button variant="outline" disabled={busy} onClick={() => decide(item, "review")}>
                    {busy ? "Saving…" : "Start review"}
                  </Button>
                )}
                <Button disabled={busy} onClick={() => decide(item, "approve")}>
                  {busy ? "Saving…" : "Approve"}
                </Button>
                <Button
                  variant="dark"
                  disabled={busy}
                  onClick={() => {
                    setRejectFor(item.id);
                    setRejectReason("");
                  }}
                >
                  Reject
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <Card className="mt-5">
      <CardHeader>
        <CardTitle>Submissions to review</CardTitle>
      </CardHeader>
      <CardContent>
        {!address && (
          <div>
            <p className="text-sm text-ink-soft">
              Connect your wallet to see submissions waiting for your review.
            </p>
            <Button
              className="mt-3"
              disabled={connecting || !installed}
              onClick={() => connect()}
            >
              {connecting ? "Connecting…" : installed ? "Connect wallet" : "Install Adena first"}
            </Button>
          </div>
        )}

        {address && (
          <div>
            <p className="text-sm text-ink-soft">
              To approve or reject, Adena asks you to sign a 1 ugnot transfer to yourself.
              Nothing is sent. It only proves the decision comes from you.
            </p>

            {notice && (
              <p className="mt-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm">
                {notice}
              </p>
            )}
            {error && (
              <p className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm">
                {error}
              </p>
            )}

            {noDb ? (
              <p className="mt-3 text-sm text-ink-soft">
                This preview has no live database, so the review queue cannot load here. It
                works on the full deployment.
              </p>
            ) : loading ? (
              <p className="mt-3 text-sm text-ink-soft">Loading submissions…</p>
            ) : (
              <div>
                {pending.length === 0 ? (
                  <p className="mt-3 text-sm text-ink-soft">
                    Nothing waiting right now. New submissions show up here.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    <p className="text-sm font-bold">
                      {pending.length} waiting for your review
                    </p>
                    {pending.map((item) => renderItem(item, true))}
                  </div>
                )}

                {decided.length > 0 && (
                  <div className="mt-6 space-y-3">
                    <p className="text-sm font-bold">Recently decided</p>
                    {decided.map((item) => renderItem(item, false))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
