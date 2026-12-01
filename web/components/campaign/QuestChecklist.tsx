"use client";

// Quest checklist: one click per quest, no forms.
// Clicking Verify sends the quest for review (no link, no note). The
// creator checks it by hand: SUBMITTED or UNDER_REVIEW shows
// "Verifying…", VERIFIED shows "Verified" and counts toward the
// Completed total, REJECTED shows "Failed" with a 30 second countdown
// before Verify can be clicked again. No XP is granted here: XP comes
// only from verified completions.
//
// One exception: a quest set to Automatic whose task is an X follow
// is checked on X the moment Verify is clicked, and a Discord join
// quest is checked on Discord the same way. Followed (or a member)
// means Verified right away; not following (or not a member) means
// Failed with the reason under the row. When the check cannot run
// (no account connected, the app unreachable), the quest falls back
// to the creator's manual review and the row says so in plain words.
// A website-visit quest is verified on the click itself.
//
// The Join button lives at the bottom of this card, not in the side
// column. It only appears once every quest is verified; before that
// the card just says how many are done. Join is the raffle entry step:
// the proofer approves the 1 GNOT fee in Adena (free when 500+ GNOT is
// staked). Gas is free while the creator's budget lasts: the budget
// covers floor(budget / 0.05) people, then the proofer pays their own gas.

import { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, Link2 } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import { addNotification } from "@/lib/notifications";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import JoinButton from "@/components/campaign/JoinButton";
import { gaslessSpots } from "@/lib/realm";
import type { PublicCampaign } from "@/lib/campaigns";
import type { SeedQuest } from "@/lib/seed";

// A quest counts as done once the creator verified it. REWARD_ELIGIBLE
// and CLAIMED are later states of a verified quest.
const DONE_STATUSES = new Set(["VERIFIED", "REWARD_ELIGIBLE", "CLAIMED"]);
// Seconds a hunter waits after a Failed result before Verify works again.
const RETRY_SECONDS = 30;

interface SubmissionState {
  questId: string;
  status: string;
  evidenceReference: string | null;
  evidenceNote: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

function questUrl(q: SeedQuest): string | null {
  const m = q.taskConfig.match(/https?:\/\/[^\s]+/);
  return m ? m[0] : null;
}

// Brand icon for the platform the quest lives on. Simple inline SVGs,
// no emoji. Falls back to a plain icon per quest type.
function PlatformIcon({ quest }: { quest: SeedQuest }) {
  const url = questUrl(quest) ?? "";
  const box = "flex size-9 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-white";
  if (url.includes("x.com") || url.includes("twitter.com")) {
    return (
      <span className={box} aria-label="X">
        <svg viewBox="0 0 24 24" className="size-5 fill-ink" aria-hidden="true">
          <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
        </svg>
      </span>
    );
  }
  if (url.includes("t.me")) {
    return (
      <span className={box} aria-label="Telegram">
        <svg viewBox="0 0 24 24" className="size-5 fill-[#229ED9]" aria-hidden="true">
          <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
        </svg>
      </span>
    );
  }
  if (url.includes("discord.gg") || url.includes("discord.com")) {
    return (
      <span className={box} aria-label="Discord">
        <svg viewBox="0 0 24 24" className="size-5 fill-[#5865F2]" aria-hidden="true">
          <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885 1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.004 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.027c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.007-.13c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.13 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.697.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.212-5.178-.974-9.693-4.084-13.682a.06.06 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418z" />
        </svg>
      </span>
    );
  }
  return (
    <span className={box} aria-label="Quest">
      <Link2 className="size-5 text-ink-soft" />
    </span>
  );
}

// Quest title with the handle (or the whole title) linked to the quest
// URL from taskConfig, when the quest has one.
function QuestTitle({ quest }: { quest: SeedQuest }) {
  const url = questUrl(quest);
  const handle = quest.title.match(/@[\w]+/);
  if (url && handle) {
    const name = handle[0];
    const idx = quest.title.indexOf(name);
    return (
      <>
        {quest.title.slice(0, idx)}
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="text-orange-700 underline decoration-orange-300 underline-offset-2 hover:text-orange-800"
        >
          {name}
        </a>
        {quest.title.slice(idx + name.length)}
      </>
    );
  }
  if (url) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="text-orange-700 underline decoration-orange-300 underline-offset-2 hover:text-orange-800"
      >
        {quest.title}
      </a>
    );
  }
  return <>{quest.title}</>;
}

export default function QuestChecklist({ campaign }: { campaign: PublicCampaign }) {
  const { address, connect } = useWallet();
  const [joined, setJoined] = useState(false);
  const [submissions, setSubmissions] = useState<Record<string, SubmissionState>>({});
  const [noDb, setNoDb] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busyQuest, setBusyQuest] = useState<string | null>(null);
  const [errorByQuest, setErrorByQuest] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    if (!address) {
      setJoined(false);
      setSubmissions({});
      setLoaded(true);
      return;
    }
    try {
      const [joinRes, subRes] = await Promise.all([
        fetch(
          `/api/campaigns/${encodeURIComponent(campaign.id)}/join?wallet=${encodeURIComponent(address)}`
        ),
        fetch(
          `/api/campaigns/${encodeURIComponent(campaign.id)}/submissions?wallet=${encodeURIComponent(address)}`
        ),
      ]);
      if (joinRes.status === 503 || subRes.status === 503) {
        setNoDb(true);
        setLoaded(true);
        return;
      }
      setNoDb(false);
      if (joinRes.ok) {
        const j = (await joinRes.json()) as { joined?: boolean };
        setJoined(!!j.joined);
      }
      if (subRes.ok) {
        const s = (await subRes.json()) as { submissions?: SubmissionState[] };
        const map: Record<string, SubmissionState> = {};
        for (const row of s.submissions ?? []) {
          // DB quest ids for seed rows are `seed-<slug>`; the UI uses slugs.
          map[row.questId.replace(/^seed-/, "")] = row;
        }
        setSubmissions(map);
      }
    } catch {
      // Offline or unreachable: leave the checklist usable, just without status.
    }
    setLoaded(true);
  }, [address, campaign.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onJoined = (e: Event) => {
      const detail = (e as CustomEvent<{ campaignId?: string }>).detail;
      if (!detail?.campaignId || detail.campaignId === campaign.id) void refresh();
    };
    window.addEventListener("questflow:joined", onJoined);
    return () => window.removeEventListener("questflow:joined", onJoined);
  }, [campaign.id, refresh]);

  // Tick once a second only while a Failed countdown is still running.
  const needsTick = Object.values(submissions).some(
    (s) => s.status === "REJECTED" && now - new Date(s.updatedAt).getTime() < RETRY_SECONDS * 1000
  );
  useEffect(() => {
    if (!needsTick) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [needsTick]);

  const verify = async (quest: SeedQuest) => {
    if (!address) {
      void connect();
      return;
    }
    setBusyQuest(quest.id);
    setErrorByQuest((prev) => ({ ...prev, [quest.id]: "" }));
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaign.id)}/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletAddress: address, questId: quest.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        details?: string[];
        submission?: { status?: string };
        autoCheck?: {
          supported?: boolean;
          xConnected?: boolean;
          checked?: string;
          checkFailed?: boolean;
          reason?: string;
        };
      };
      if (!res.ok) {
        setErrorByQuest((prev) => ({
          ...prev,
          [quest.id]: data.details?.[0] ?? data.error ?? "Couldn't verify. Try again.",
        }));
        return;
      }
      const status = data.submission?.status ?? "";
      if (status === "VERIFIED" || status === "REWARD_ELIGIBLE") {
        addNotification(address, {
          kind: "evidence",
          ref: `evidence:${campaign.id}:${quest.id}`,
          title: "Verified",
          body:
            data.autoCheck?.checked === "visited"
              ? `${quest.title} (${campaign.title}). Visit verified, you got ${quest.xpReward} XP.`
              : data.autoCheck?.checked === "member"
                ? `${quest.title} (${campaign.title}). We checked your Discord server membership, you got ${quest.xpReward} XP.`
                : `${quest.title} (${campaign.title}). We checked your X follow, you got ${quest.xpReward} XP.`,
        });
      } else if (data.autoCheck?.checked === "not_following" || data.autoCheck?.checked === "not_member") {
        // Decided Failed by the X or Discord check: the row shows
        // Failed with the reason once it reloads, so no note is
        // needed here.
      } else {
        // Manual review, or the X/Discord check could not run: the quest is
        // with the creator now. The plain reason (no X connected, X
        // unreachable) shows under the row.
        if (data.autoCheck?.reason) {
          setErrorByQuest((prev) => ({ ...prev, [quest.id]: data.autoCheck?.reason ?? "" }));
        }
        addNotification(address, {
          kind: "evidence",
          ref: `evidence:${campaign.id}:${quest.id}`,
          title: "Verification requested",
          body: `${quest.title} (${campaign.title}). We are checking it. You get the XP once it is verified.`,
        });
      }
      void refresh();
    } catch {
      setErrorByQuest((prev) => ({
        ...prev,
        [quest.id]: "Couldn't verify. Check your connection and try again.",
      }));
    } finally {
      setBusyQuest(null);
    }
  };

  const totalXp = campaign.quests.reduce((s, q) => s + q.xpReward, 0);
  const doneCount = campaign.quests.filter((q) => DONE_STATUSES.has(submissions[q.id]?.status ?? "")).length;
  const allVerified = campaign.quests.length > 0 && doneCount === campaign.quests.length;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>Quest checklist · {totalXp} XP total</CardTitle>
          <span className="shrink-0 text-sm font-bold text-ink-soft">
            ({doneCount}/{campaign.quests.length}) Completed
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {campaign.quests.map((q) => {
          const sub = submissions[q.id];
          const status = sub?.status ?? "";
          const isDone = DONE_STATUSES.has(status);
          const isPending = status === "SUBMITTED" || status === "UNDER_REVIEW";
          const isRejected = status === "REJECTED";
          // Seconds left before Verify works again after a Failed result.
          // The clock starts at the decision time, so a reload does not
          // reset it.
          const retryLeft = isRejected
            ? Math.max(0, RETRY_SECONDS - Math.floor((now - new Date(sub.updatedAt).getTime()) / 1000))
            : 0;
          const error = errorByQuest[q.id];
          return (
            <div key={q.id} className="rounded-lg border-2 border-ink bg-cream p-4">
              <div className="flex items-start gap-3">
                <PlatformIcon quest={q} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold">
                    <QuestTitle quest={q} />
                  </p>
                  {isPending && sub && (
                    <p className="mt-1 text-xs text-ink-soft">
                      Submitted {new Date(sub.createdAt).toLocaleString()}
                    </p>
                  )}
                  {isRejected && retryLeft > 0 && (
                    <p className="mt-1 text-xs font-medium text-rose-600">
                      Failed. You can verify again in {retryLeft}s.
                    </p>
                  )}
                  {isRejected && sub.rejectionReason && (
                    <p className="mt-1 text-xs text-ink-soft">{sub.rejectionReason}</p>
                  )}
                  {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded-md border-2 border-ink bg-orange-500 px-2 py-1 text-xs font-bold">
                    {q.xpReward} XP
                  </span>
                  {isDone ? (
                    <Button size="sm" variant="outline" disabled>
                      <Check /> Verified
                    </Button>
                  ) : isPending ? (
                    <Button size="sm" disabled>
                      Verifying…
                    </Button>
                  ) : isRejected && retryLeft > 0 ? (
                    <Button size="sm" disabled>
                      Failed · {retryLeft}s
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => void verify(q)} disabled={busyQuest === q.id}>
                      {busyQuest === q.id ? "Verifying…" : "Verify"}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
          We check it for you. You get the XP once it is verified.
        </p>
        <div className="border-t-2 border-dashed border-ink/20 pt-4">
          {loaded && address && noDb && (
            <p className="mb-3 text-xs font-medium text-ink-soft">
              Submissions do not save on this preview. Joining is saved on this device.
            </p>
          )}
          {allVerified ? (
            <div className="space-y-2">
              <JoinButton
                campaignId={campaign.id}
                campaignTitle={campaign.title}
                status={campaign.status}
                gasBudgetGnot={campaign.gasBudgetGnot}
              />
              {campaign.gasBudgetGnot > 0 && (
                <p className="text-xs font-medium text-ink-soft">
                  Gasless while the creator&apos;s budget lasts, it covers the first{" "}
                  {gaslessSpots(campaign.gasBudgetGnot)} people.
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm font-bold">
              {joined
                ? `You're in. Finish all quests to enter the raffle (${doneCount}/${campaign.quests.length} verified).`
                : `Finish all quests to join the raffle (${doneCount}/${campaign.quests.length} verified).`}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
