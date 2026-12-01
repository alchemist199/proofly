"use client";

// Proofer dashboard (Phase 3): joined campaigns with per-quest status,
// submission history, and XP. Data comes from /api/hunter/[wallet]
// (Postgres). On a deployment with no database the dashboard falls back
// to joins saved on this device and says so plainly.
// XP is honest: it stays 0 until verification exists (Phase 4), because
// XP is granted only by verified completions. No fake XP, no fake badges.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Coins, Link2, Ticket, Trophy, Wallet } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import ConnectWallet from "@/components/wallet/ConnectWallet";
import TopNav from "@/components/layout/TopNav";
import ProfileEditor from "@/components/profile/ProfileEditor";
import { getJoinedCampaignIds } from "@/components/campaign/JoinButton";
import { SEED_CAMPAIGNS } from "@/lib/seed";
import { displayName, loadProfile, PROFILE_EVENT, type UserProfile } from "@/lib/profile";
import { countBindings, loadBindings } from "@/lib/bindings";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Not started",
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  VERIFIED: "Verified",
  REJECTED: "Rejected",
  REWARD_ELIGIBLE: "Reward eligible",
  CLAIMED: "Claimed",
};

interface HunterQuest {
  questId: string;
  title: string;
  xpReward: number;
  required: boolean;
  status: string;
}

interface HunterCampaign {
  campaignId: string;
  title: string;
  projectName: string;
  category: string;
  endDate: string;
  joinedAt: string;
  rewardPoolGnot: number;
  rewardToken: string;
  winnerCount: number;
  winnersAnnounced: boolean;
  isWinner: boolean;
  quests: HunterQuest[];
}

interface HunterSubmission {
  id: string;
  campaignId: string;
  campaignTitle: string;
  questId: string;
  questTitle: string;
  status: string;
  evidenceReference: string | null;
  evidenceNote: string | null;
  createdAt: string;
  updatedAt: string;
}

function statusText(status: string) {
  if (status === "VERIFIED" || status === "REWARD_ELIGIBLE" || status === "CLAIMED") {
    return <span className="text-xs font-bold text-emerald-700">{STATUS_LABEL[status] ?? status}</span>;
  }
  if (status === "SUBMITTED" || status === "UNDER_REVIEW") {
    return <span className="text-xs font-bold text-orange-700">{STATUS_LABEL[status] ?? status}</span>;
  }
  if (status === "REJECTED") {
    return <span className="text-xs font-bold text-rose-700">{STATUS_LABEL[status] ?? status}</span>;
  }
  return <span className="text-xs font-bold text-ink-soft">Not started</span>;
}

export default function ProfileDashboard() {
  const { address } = useWallet();
  const [joined, setJoined] = useState<HunterCampaign[]>([]);
  const [submissions, setSubmissions] = useState<HunterSubmission[]>([]);
  const [xp, setXp] = useState(0);
  const [raffleEntries, setRaffleEntries] = useState(0);
  const [noDb, setNoDb] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [boundCount, setBoundCount] = useState(0);
  const [stake, setStake] = useState<{ staked: number; feeWaived: boolean } | null>(null);
  const [profile, setProfile] = useState<UserProfile>({});

  useEffect(() => {
    setBoundCount(address ? countBindings(loadBindings(address)) : 0);
    setProfile(address ? loadProfile(address) : {});
    const onProfile = () => setProfile(address ? loadProfile(address) : {});
    window.addEventListener(PROFILE_EVENT, onProfile);
    return () => window.removeEventListener(PROFILE_EVENT, onProfile);
  }, [address]);

  const refresh = useCallback(async () => {
    if (!address) {
      setJoined([]);
      setSubmissions([]);
      setLoaded(true);
      return;
    }
    try {
      const res = await fetch(`/api/hunter/${encodeURIComponent(address)}`);
      if (res.status === 503) {
        // No database on this deployment: show joins saved on this device.
        setNoDb(true);
        const localIds = getJoinedCampaignIds();
        setJoined(
          SEED_CAMPAIGNS.filter((c) => localIds.includes(c.id)).map((c) => ({
            campaignId: c.id,
            title: c.title,
            projectName: c.projectName,
            category: c.category,
            endDate: c.endDate,
            joinedAt: "",
            rewardPoolGnot: c.rewardPoolGnot,
            rewardToken: c.rewardToken,
            winnerCount: c.winnerCount,
            winnersAnnounced: false,
            isWinner: false,
            quests: c.quests.map((q) => ({
              questId: q.id,
              title: q.title,
              xpReward: q.xpReward,
              required: q.required,
              status: "NOT_STARTED",
            })),
          }))
        );
        setSubmissions([]);
        setLoaded(true);
        return;
      }
      setNoDb(false);
      if (res.ok) {
        const data = (await res.json()) as {
          xp?: number;
          raffleEntries?: number;
          joined?: HunterCampaign[];
          submissions?: HunterSubmission[];
          stake?: { staked: number; feeWaived: boolean; raffleFeeGnot: number };
        };
        setXp(data.xp ?? 0);
        setRaffleEntries(data.raffleEntries ?? 0);
        setJoined(data.joined ?? []);
        setSubmissions(data.submissions ?? []);
        setStake(data.stake ?? null);
      }
    } catch {
      // Offline: keep the empty state, don't crash the page.
    }
    setLoaded(true);
  }, [address]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!address) {
    return (
      <div>
        <TopNav title="Profile" subtitle="Your quests, XP, and rewards" />
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Connect your wallet to start</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="flex items-start gap-2 text-sm leading-relaxed text-ink-soft">
              <Wallet className="mt-0.5 size-4 shrink-0" />
              Your Adena wallet address is your proofer identity. No password, no email. Connect to see your
              quests, XP, and raffle entries.
            </p>
            <ConnectWallet />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <TopNav title="Profile" subtitle={`Signed in as ${displayName(address, profile)}`} />
      <div className="mt-6">
        <ProfileEditor />
      </div>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2"><Trophy className="size-5 text-orange-600" /> XP</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-4xl">{xp} XP</p>
            <p className="mt-1 text-sm text-ink-soft">
              Level 1. New proofer. You get XP when your submissions are verified.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2"><Ticket className="size-5 text-orange-600" /> Raffle entries</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-4xl">{raffleEntries}</p>
            <p className="mt-1 text-sm text-ink-soft">Entries appear after quest verification.</p>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-5">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="flex items-center gap-2 font-bold">
              <Link2 className="size-4 text-orange-600" /> Connected accounts
            </p>
            <p className="mt-1 text-sm text-ink-soft">
              {boundCount} of 6 accounts bound. Binds attach to your GNOT address.
            </p>
          </div>
          <Link href="/settings" className="text-sm font-bold text-orange-700 hover:underline">
            Manage →
          </Link>
        </CardContent>
      </Card>

      <Card className="mt-5">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="flex items-center gap-2 font-bold">
              <Coins className="size-4 text-orange-600" /> Your stake
            </p>
            <p className="mt-1 text-sm text-ink-soft">
              {stake && stake.staked > 0
                ? `${stake.staked} GNOT staked. ${stake.feeWaived ? "Raffle fee free on every campaign." : "Stake 500 GNOT to make the raffle fee free."}`
                : "No stake yet. Stake 500 GNOT and the raffle fee is free."}
            </p>
          </div>
          <Link href="/stake" className="text-sm font-bold text-orange-700 hover:underline">
            Manage stake →
          </Link>
        </CardContent>
      </Card>

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>My quests</CardTitle>
        </CardHeader>
        <CardContent>
          {!loaded ? (
            <p className="text-sm text-ink-soft">Loading…</p>
          ) : joined.length === 0 ? (
            <p className="text-sm text-ink-soft">
              You have not joined any campaign yet.{" "}
              <Link href="/explore" className="font-bold text-orange-700 hover:underline">
                Browse quests →
              </Link>
            </p>
          ) : (
            <ul className="space-y-3">
              {joined.map((c) => {
                const done = c.quests.filter((q) => q.status === "SUBMITTED").length;
                return (
                  <li
                    key={c.campaignId}
                    className="rounded-lg border-2 border-ink bg-cream p-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="font-bold">{c.title}</p>
                        <p className="text-xs text-ink-soft">
                          {c.projectName} · ends {c.endDate}
                          {done > 0 ? ` · ${done} submitted` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-orange-700">Joined</span>
                        <Link
                          href={`/campaigns/${c.campaignId}`}
                          className="text-sm font-bold text-orange-700 hover:underline"
                        >
                          Open →
                        </Link>
                      </div>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {c.quests.map((q) => (
                        <li key={q.questId} className="flex items-center justify-between gap-2 text-sm">
                          <span>
                            {q.title} <span className="text-xs text-ink-soft">· {q.xpReward} XP</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
          {noDb && (
            <p className="mt-3 text-xs text-ink-soft">
              Joins shown here are the ones saved on this device.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="mt-5">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="flex items-center gap-2 font-bold">
              <Ticket className="size-4 text-orange-600" /> Rewards
            </p>
            <p className="mt-1 text-sm text-ink-soft">
              {joined.length === 0
                ? "Raffles, wins, and claims live in the Reward Center."
                : `You joined ${joined.length} ${joined.length === 1 ? "raffle" : "raffles"}. Wins and claims live in the Reward Center.`}
            </p>
          </div>
          <Link href="/rewards" className="text-sm font-bold text-orange-700 hover:underline">
            Open Reward Center →
          </Link>
        </CardContent>
      </Card>

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>Quest history</CardTitle>
        </CardHeader>
        <CardContent>
          {!loaded ? (
            <p className="text-sm text-ink-soft">Loading…</p>
          ) : submissions.length === 0 ? (
            <p className="text-sm text-ink-soft">
              {noDb
                ? "Submissions do not save on this preview."
                : "No submissions yet. Join a campaign and submit evidence for a quest."}
            </p>
          ) : (
            <ul className="space-y-3">
              {submissions.map((s) => (
                <li key={s.id} className="rounded-lg border-2 border-ink bg-cream p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold">{s.questTitle}</p>
                    {statusText(s.status)}
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    {s.campaignTitle} · {new Date(s.createdAt).toLocaleString()}
                  </p>
                  {s.evidenceReference && (
                    <p className="mt-1 break-all text-xs font-medium text-ink-soft">
                      Link: {s.evidenceReference}
                    </p>
                  )}
                  {s.evidenceNote && (
                    <p className="mt-1 text-xs text-ink-soft">Note: {s.evidenceNote}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
