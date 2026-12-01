"use client";

// Campaign builder: one simple page (Quest info -> Reward -> Tasks).
// Used by /creator/new (create) and /creator/[id] (edit a draft).
// Everything is visible on one scroll, no steps. All validation runs
// server-side in the API routes; this form mirrors the same rules
// client-side for fast feedback only. Saving a draft never publishes
// anything, and publishing puts the quest live right away (pay-to-publish:
// the deposit + fee is the gate, there is no admin review step). The
// raffle is always a lucky draw; nothing here pretends a payout that
// does not exist yet.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Eye,
  Plus,
  Send,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import { downscaleBanner, isUploadableImage } from "@/lib/profile";
import { loadBindings } from "@/lib/bindings";
import {
  connectEvmWallet,
  isEvmInstalled,
  shortEvmAddress,
  switchEvmChain,
} from "@/lib/evm";
import {
  DEFAULT_EVM_NETWORK_ID,
  EVM_NETWORKS,
  fetchErc20Balance,
  fetchNativeBalance,
  getEvmNetwork,
  type EvmNetworkId,
} from "@/lib/evm-networks";
import { CAMPAIGN_CATEGORIES } from "@/lib/validation";
import type { RewardToken, RewardType, SeedCampaign } from "@/lib/seed";
import { perWinnerAmount } from "@/lib/seed";
import { payForPublish, type PublishCampaignSummary, type PublishProof } from "@/lib/publish-payment";
import CampaignCard from "@/components/campaign/CampaignCard";
import TopNav from "@/components/layout/TopNav";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export type TaskType = "SOCIAL" | "ONCHAIN" | "KNOWLEDGE" | "CONTRIBUTION";
export type TaskPlatform = "x" | "discord" | "telegram" | "link" | "other";

export interface BuilderTaskMeta {
  platform: TaskPlatform;
  handle: string;
  inviteUrl: string;
  serverName: string;
  requireRole: boolean;
  roleName: string;
}

export interface BuilderQuest {
  title: string;
  description: string;
  taskType: TaskType;
  verificationType: "AUTOMATIC" | "MANUAL";
  required: boolean;
  xpReward: string;
  taskConfig: string;
  taskMeta: BuilderTaskMeta;
}

export interface BuilderRewardExtras {
  nftEnabled: boolean;
  nftName: string;
  nftLink: string;
  discordRoleEnabled: boolean;
  discordServer: string;
  discordRole: string;
  pointsEnabled: boolean;
  points: string;
}

export interface BuilderState {
  // No project picker anymore (user order 2026-12-01): the creator
  // just types the project here, part of the quest itself. An empty
  // project name falls back to the quest title at save time.
  projectName: string;
  projectDescription: string;
  projectLogo: string;
  // Project banner uploaded in the form (downscaled JPEG data URL).
  // Empty means no banner.
  projectBannerUrl: string;
  // Banner crop position, CSS object-position like "50% 30%".
  // Horizontal is always 50% (centered); the slider moves it up
  // and down. Default centered.
  projectBannerPosition: string;
  title: string;
  description: string;
  category: string;
  startDate: string;
  endDate: string;
  rewardPoolGnot: string;
  rewardToken: RewardToken;
  rewardType: RewardType;
  rewardExtras: BuilderRewardExtras;
  winnerCount: string;
  raffleFeeGnot: string;
  gasBudgetGnot: string;
  // Platform fee picked at publish: $15 either way, GNOT as 15 GNOT
  // flat (1 GNOT counted as $1, no live price), STABLE as $15 in
  // USDC/USDT on EVM.
  platformFeeMethod: "GNOT" | "STABLE";
  eligibility: string[];
  quests: BuilderQuest[];
}

export interface BuilderInitial extends BuilderState {
  id: string;
  status: string;
}

const TASK_TYPES: { value: TaskType; label: string; hint: string }[] = [
  { value: "SOCIAL", label: "Social", hint: "Follow, repost, like, reply, share" },
  { value: "ONCHAIN", label: "On-chain", hint: "Connect, hold, transact, deploy, mint" },
  { value: "KNOWLEDGE", label: "Knowledge", hint: "Quiz, docs reading, tutorial" },
  { value: "CONTRIBUTION", label: "Contribution", hint: "Article, thread, video, bug report" },
];

const PLATFORMS: { value: TaskPlatform; label: string }[] = [
  { value: "x", label: "X (Twitter)" },
  { value: "discord", label: "Discord" },
  { value: "telegram", label: "Telegram" },
  { value: "link", label: "Website link" },
  { value: "other", label: "Other" },
];

function todayPlus(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function emptyTaskMeta(platform: TaskPlatform): BuilderTaskMeta {
  return {
    platform,
    handle: "",
    inviteUrl: "",
    serverName: "",
    requireRole: false,
    roleName: "",
  };
}

export function emptyBuilderState(): BuilderState {
  // Dates start empty and are filled with defaults on mount (client-only
  // effect below). Computing Date.now() here would run during prerender
  // and Next 16 cache components rejects it in a Client Component.
  return {
    projectName: "",
    projectDescription: "",
    projectLogo: "",
    projectBannerUrl: "",
    projectBannerPosition: "50% 50%",
    title: "",
    description: "",
    category: "On-chain",
    startDate: "",
    endDate: "",
    // Default pool already clears the minimum (2500 GNOT is
    // about $115 at the live price), so a new creator does not open
    // the form on a failing value.
    rewardPoolGnot: "2500",
    rewardToken: "GNOT",
    rewardType: "LUCKY_DRAW",
    rewardExtras: {
      nftEnabled: false,
      nftName: "",
      nftLink: "",
      discordRoleEnabled: false,
      discordServer: "",
      discordRole: "",
      pointsEnabled: false,
      points: "",
    },
    winnerCount: "50",
    raffleFeeGnot: "1",
    gasBudgetGnot: "0",
    platformFeeMethod: "GNOT",
    eligibility: [],
    quests: [
      {
        title: "",
        description: "",
        taskType: "SOCIAL",
        verificationType: "MANUAL",
        required: true,
        xpReward: "50",
        taskConfig: "",
        taskMeta: emptyTaskMeta("x"),
      },
    ],
  };
}

function emptyQuest(): BuilderQuest {
  return {
    title: "",
    description: "",
    taskType: "SOCIAL",
    verificationType: "MANUAL",
    required: true,
    xpReward: "50",
    taskConfig: "",
    taskMeta: emptyTaskMeta("x"),
  };
}

function labelCls() {
  return "mb-1 block text-sm font-bold";
}

function errorText(errors: string[], key: string): string | null {
  return errors.find((e) => e.startsWith(`${key}:`))?.slice(key.length + 1).trim() ?? null;
}

// The plain-text check note stored with the quest. The proofer page
// pulls the first URL out of this string, so the URL always comes
// first for platform tasks.
function composeTaskConfig(q: BuilderQuest): string {
  const m = q.taskMeta;
  if (m.platform === "x") {
    return m.handle ? `https://x.com/${m.handle.replace(/^@/, "")}` : "";
  }
  if (m.platform === "discord") {
    let s = m.inviteUrl ? `Invite: ${m.inviteUrl}` : "";
    if (m.serverName) s += `${s ? " · " : ""}Server: ${m.serverName}`;
    if (m.requireRole && m.roleName) s += `${s ? " · " : ""}Role required: ${m.roleName}`;
    return s;
  }
  if (m.platform === "telegram" || m.platform === "link") {
    return m.inviteUrl;
  }
  return q.taskConfig;
}

// Only the fields the creator actually filled, plus the platform.
function cleanTaskMeta(q: BuilderQuest): Record<string, unknown> {
  const m = q.taskMeta;
  const out: Record<string, unknown> = { platform: m.platform };
  if (m.handle.trim()) out.handle = m.handle.trim().replace(/^@/, "");
  if (m.inviteUrl.trim()) out.inviteUrl = m.inviteUrl.trim();
  if (m.serverName.trim()) out.serverName = m.serverName.trim();
  if (m.requireRole) out.requireRole = true;
  if (m.roleName.trim()) out.roleName = m.roleName.trim();
  return out;
}

export default function CampaignBuilder({
  initial,
  mode,
}: {
  initial: BuilderInitial | null;
  mode: "create" | "edit";
}) {
  const { address, installed, connect, connecting } = useWallet();
  const [state, setState] = useState<BuilderState>(() => initial ?? emptyBuilderState());
  const [errors, setErrors] = useState<string[]>([]);
  const [apiError, setApiError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "publish" | null>(null);
  const [savedId, setSavedId] = useState<string | null>(initial?.id ?? null);
  const [savedStatus, setSavedStatus] = useState<string | null>(initial?.status ?? null);
  const [done, setDone] = useState(false);
  // Banner upload error (wrong file type, unreadable file). The old
  // banner stays visible when an upload fails, never a blank.
  const [bannerError, setBannerError] = useState<string | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  const set = useCallback(<K extends keyof BuilderState>(key: K, value: BuilderState[K]) => {
    setState((s) => ({ ...s, [key]: value }));
  }, []);

  // Default dates (today -> +30 days) are applied on mount, client-side
  // only, so no Date.now() runs during prerendering.
  const defaultsApplied = useRef(false);
  useEffect(() => {
    if (initial || defaultsApplied.current) return;
    defaultsApplied.current = true;
    setState((s) => ({
      ...s,
      startDate: s.startDate || todayPlus(0),
      endDate: s.endDate || todayPlus(30),
    }));
  }, [initial]);

  // Live GNOT price for the fee and the $ estimate. Server route
  // /api/gnot-price reads KuCoin; null means KuCoin could not be
  // reached, and the UI says so instead of guessing a price.
  const [gnotPrice, setGnotPrice] = useState<{ usdPerGnot: number; stale: boolean } | null>(null);
  const [priceFailed, setPriceFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/gnot-price")
      .then(async (res) => {
        const data = await res.json();
        if (!alive) return;
        if (data.price && Number.isFinite(data.price.usdPerGnot)) {
          setGnotPrice({ usdPerGnot: data.price.usdPerGnot, stale: !!data.price.stale });
        } else {
          setPriceFailed(true);
        }
      })
      .catch(() => {
        if (alive) setPriceFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // ---- EVM wallet (only when the creator pays on EVM) -------------
  // Shown when the platform fee is STABLE ($15 in USDC/USDT) or the
  // reward token is USDC/USDT. Connecting only checks the balance;
  // the payment itself moves when the creator publishes, and the
  // network they picked is stored with the campaign then.
  const needsEvm = state.platformFeeMethod === "STABLE" || state.rewardToken === "USDC" || state.rewardToken === "USDT";
  const [evmNetworkId, setEvmNetworkId] = useState<EvmNetworkId>(DEFAULT_EVM_NETWORK_ID);
  const evmNetwork = getEvmNetwork(evmNetworkId);
  const [evmAddress, setEvmAddress] = useState<string | null>(null);
  const [evmConnecting, setEvmConnecting] = useState(false);
  const [evmError, setEvmError] = useState<string | null>(null);
  const [evmChainNote, setEvmChainNote] = useState<string | null>(null);
  // Balances read from the public RPC of the chosen network, keyed by
  // symbol. Null means the read failed, not zero.
  const [evmBalances, setEvmBalances] = useState<Record<string, number | null>>({});
  const [evmBalancesLoading, setEvmBalancesLoading] = useState(false);
  const [evmBalancesFailed, setEvmBalancesFailed] = useState(false);
  // EVM address bound in Settings (same device, keyed by the GNOT
  // address). Read on mount only, localStorage does not exist during
  // prerender.
  const [boundEvm, setBoundEvm] = useState<string | null>(null);
  useEffect(() => {
    setBoundEvm(address ? (loadBindings(address).evm?.address ?? null) : null);
  }, [address]);

  async function connectEvm() {
    if (!isEvmInstalled()) {
      setEvmError("No EVM wallet found in this browser. Install MetaMask first, then connect.");
      return;
    }
    setEvmConnecting(true);
    setEvmError(null);
    setEvmChainNote(null);
    try {
      const addr = await connectEvmWallet();
      setEvmAddress(addr);
      // Offer the wallet the chosen network. If the user says no,
      // balances still read from the public RPC below, but the wallet
      // has to be on the right network before paying at publish.
      const switched = await switchEvmChain(evmNetwork);
      if (!switched) {
        setEvmChainNote(
          `Your wallet stayed on its current network. Balances below are read from ${evmNetwork.label}. Switch to ${evmNetwork.label} in your wallet before paying.`
        );
      }
    } catch (e) {
      setEvmError(e instanceof Error ? e.message : "The wallet did not connect.");
    } finally {
      setEvmConnecting(false);
    }
  }

  function disconnectEvm() {
    setEvmAddress(null);
    setEvmBalances({});
    setEvmBalancesFailed(false);
    setEvmChainNote(null);
    setEvmError(null);
  }

  // Read the balances that matter for this quest, from the public RPC
  // of the chosen network. Re-reads when the wallet, the network, or
  // the amounts change.
  useEffect(() => {
    if (!needsEvm || !evmAddress) {
      setEvmBalances({});
      setEvmBalancesFailed(false);
      return;
    }
    let alive = true;
    setEvmBalancesLoading(true);
    setEvmBalancesFailed(false);
    const net = getEvmNetwork(evmNetworkId);
    const jobs: Promise<[string, number | null]>[] = net.tokens.map(
      async (t): Promise<[string, number | null]> => [
        t.symbol,
        await fetchErc20Balance(net.rpcUrl, t, evmAddress),
      ]
    );
    if (net.id === "eth-sepolia") {
      jobs.push(
        (async (): Promise<[string, number | null]> => [
          "ETH",
          await fetchNativeBalance(net.rpcUrl, evmAddress),
        ])()
      );
    }
    Promise.all(jobs)
      .then((rows) => {
        if (!alive) return;
        const next: Record<string, number | null> = {};
        let failed = false;
        for (const [sym, bal] of rows) {
          next[sym] = bal;
          if (bal === null) failed = true;
        }
        setEvmBalances(next);
        setEvmBalancesFailed(failed);
      })
      .finally(() => {
        if (alive) setEvmBalancesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [needsEvm, evmAddress, evmNetworkId]);

  // What the creator has to hold on the chosen network. The reward
  // pool sits in the reward token; the $15 fee can be paid in USDC
  // or USDT, so it needs $15 in either one (on testnets USDT does
  // not exist, so it has to be USDC).
  const evmPoolNeeded = useMemo(() => {
    if (state.rewardToken !== "USDC" && state.rewardToken !== "USDT") return 0;
    return Number(state.rewardPoolGnot) || 0;
  }, [state.rewardToken, state.rewardPoolGnot]);
  const evmRewardShort = useMemo(() => {
    if (evmPoolNeeded <= 0) return false;
    const bal = evmBalances[state.rewardToken];
    return bal !== null && bal !== undefined && bal < evmPoolNeeded;
  }, [evmBalances, evmPoolNeeded, state.rewardToken]);
  const evmRewardUnavailable = useMemo(() => {
    if (state.rewardToken !== "USDC" && state.rewardToken !== "USDT") return false;
    return !evmNetwork.tokens.some((t) => t.symbol === state.rewardToken);
  }, [evmNetwork, state.rewardToken]);
  const evmFeeCovered = useMemo(() => {
    if (state.platformFeeMethod !== "STABLE") return true;
    const usdc = evmBalances.USDC;
    const usdt = evmBalances.USDT;
    const hasUsdc = usdc !== null && usdc !== undefined && usdc >= 15;
    const hasUsdt = usdt !== null && usdt !== undefined && usdt >= 15;
    // On testnets USDT does not exist, so only USDC can cover it.
    if (evmNetwork.tokens.length === 1) return hasUsdc;
    return hasUsdc || hasUsdt;
  }, [evmBalances, evmNetwork, state.platformFeeMethod]);
  const evmBoundMismatch =
    evmAddress !== null &&
    boundEvm !== null &&
    evmAddress.toLowerCase() !== boundEvm.toLowerCase();

  const preview: SeedCampaign = useMemo(() => {
    const quests = state.quests.map((q, i) => ({
      id: `preview-q${i}`,
      title: q.title || "Untitled quest",
      description: q.description || "Quest description…",
      taskType: (q.taskType === "SOCIAL"
        ? "social"
        : q.taskType === "ONCHAIN"
          ? "onchain"
          : q.taskType === "KNOWLEDGE"
            ? "knowledge"
            : "contribution") as SeedCampaign["quests"][number]["taskType"],
      verificationType: (q.verificationType === "AUTOMATIC" ? "automatic" : "manual") as
        | "automatic"
        | "manual",
      required: q.required,
      xpReward: Number(q.xpReward) || 0,
      taskConfig: composeTaskConfig(q) || q.taskConfig || "",
    }));
    return {
      id: savedId ?? "preview",
      projectName: state.projectName.trim() || state.title.trim() || "Your project",
      projectDescription:
        state.projectDescription.trim() || state.description.trim() || "Your project, in one line.",
      projectBannerUrl: state.projectBannerUrl || undefined,
      projectBannerPosition: state.projectBannerPosition || undefined,
      projectLogo: state.projectLogo.trim() || undefined,
      title: state.title || "Untitled campaign",
      description: state.description || "Campaign description…",
      category: state.category,
      creatorWallet: address ?? "g1…",
      startDate: state.startDate,
      endDate: state.endDate,
      participants: 0,
      rewardPoolGnot: Number(state.rewardPoolGnot) || 0,
      rewardToken: state.rewardToken,
      rewardType: state.rewardType,
      winnerCount: Number(state.winnerCount) || 50,
      raffleFeeGnot: 1,
      feeDestination: "platform",
      gasBudgetGnot: Number(state.gasBudgetGnot) || 0,
      status: (savedStatus ?? "draft") as SeedCampaign["status"],
      quests,
      source: "db",
    };
  }, [state, address, savedId, savedStatus]);

  const totalXp = useMemo(
    () => state.quests.reduce((s, q) => s + (Number(q.xpReward) || 0), 0),
    [state.quests]
  );

  const eachWinner = useMemo(
    () =>
      perWinnerAmount({
        rewardPoolGnot: Number(state.rewardPoolGnot) || 0,
        rewardToken: state.rewardToken,
        winnerCount: Number(state.winnerCount) || 50,
      }),
    [state.rewardPoolGnot, state.rewardToken, state.winnerCount]
  );

  // Platform fee: $15 either way, STABLE in USDC/USDT on EVM, GNOT
  // as 15 GNOT flat (1 GNOT counted as $1, no live price).
  const feeUsd = 15;
  const feeGnot = state.platformFeeMethod === "GNOT" ? 15 : null;
  // Deposit in $: GNOT uses the live price, USDC/USDT are 1:1,
  // whitelist has no pool. Null when the price is unknown.
  const depositUsd = useMemo(() => {
    const pool = Number(state.rewardPoolGnot) || 0;
    if (state.rewardToken === "WHITELIST") return 0;
    if (state.rewardToken === "GNOT") return gnotPrice ? pool * gnotPrice.usdPerGnot : null;
    return pool;
  }, [state.rewardPoolGnot, state.rewardToken, gnotPrice]);
  const totalUsd = depositUsd === null ? null : depositUsd + feeUsd;

  // Banner crop: the form preview uses the exact same 16:9 frame
  // as the quest card (aspect-video + object-cover), so what the
  // creator sees is what proofers get. Vertical position 0 shows
  // the top of the image, 100 the bottom.
  const bannerY = useMemo(() => {
    const n = Number(state.projectBannerPosition.split(" ")[1]?.replace("%", ""));
    return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 50;
  }, [state.projectBannerPosition]);
  const setBannerY = (y: number) =>
    set("projectBannerPosition", `50% ${Math.min(100, Math.max(0, Math.round(y)))}%`);

  const eligibilityLines = useMemo(
    () => state.eligibility.map((r) => r.trim()).filter((r) => r.length > 0),
    [state.eligibility]
  );

  function validate(): string[] {
    const errs: string[] = [];
    // No project picker: the project is just typed here. An empty
    // name falls back to the quest title at save time, so only filled
    // fields are checked.
    if (state.projectName.trim() && (state.projectName.trim().length < 3 || state.projectName.trim().length > 80))
      errs.push("projectName: project name must be 3-80 characters.");
    if (state.projectDescription.trim() && (state.projectDescription.trim().length < 10 || state.projectDescription.trim().length > 500))
      errs.push("projectDescription: project description must be 10-500 characters.");
    if (state.projectLogo.trim() && !/^https:\/\/\S{1,500}$/.test(state.projectLogo.trim()))
      errs.push("projectLogo: project logo must be an https:// URL.");
    if (state.title.trim().length < 3 || state.title.trim().length > 120)
      errs.push("title: campaign title must be 3-120 characters.");
    if (state.description.trim() && (state.description.trim().length < 10 || state.description.trim().length > 2000))
      errs.push("description: campaign description must be 10-2000 characters when filled.");
    if (!CAMPAIGN_CATEGORIES.includes(state.category as (typeof CAMPAIGN_CATEGORIES)[number]))
      errs.push("category: pick a category.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(state.startDate)) errs.push("startDate: pick a start date.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(state.endDate)) errs.push("endDate: pick an end date.");
    if (state.startDate && state.endDate && state.endDate <= state.startDate)
      errs.push("endDate: end date must be after the start date.");
    const pool = Number(state.rewardPoolGnot);
    const isWhitelist = state.rewardToken === "WHITELIST";
    if (isWhitelist) {
      if (pool !== 0) errs.push("pool: whitelist campaigns have no reward pool amount.");
    } else if (!Number.isFinite(pool) || pool <= 0 || pool > 1000000) {
      errs.push("pool: reward pool must be more than 0 and at most 1000000.");
    } else {
      // Minimum reward pool (user order 2026-12-01; GNOT minimum
      // changed to 100 GNOT the same day): GNOT pools need 100 GNOT,
      // USDC/USDT pools need $100. Editing a draft without touching
      // the pool keeps the old pool, even if it was created before
      // this rule.
      const poolUnchanged =
        initial !== null &&
        Number(initial.rewardPoolGnot) === pool &&
        initial.rewardToken === state.rewardToken;
      if (!poolUnchanged) {
        if (state.rewardToken === "GNOT") {
          if (pool < 100) {
            errs.push("pool: reward pool must be at least 100 GNOT per quest.");
          }
        } else if (depositUsd === null) {
          errs.push("pool: live price unavailable, the $100 minimum cannot be checked yet. Try again in a moment.");
        } else if (depositUsd < 100) {
          errs.push("pool: reward pool must be at least $100 per quest.");
        }
      }
    }
    const winners = Number(state.winnerCount);
    if (!Number.isInteger(winners) || winners < 1 || winners > 1000)
      errs.push("winners: winner count must be a whole number between 1 and 1000.");
    // Raffle fee is fixed at 1 GNOT to Proofly for every campaign.
    // Gas budget is what the creator deposits to sponsor gas (0-1000
    // GNOT, 0 means no sponsorship). No fee vs pool check: the fee
    // never goes into the prize pool.
    const gas = Number(state.gasBudgetGnot);
    if (!Number.isFinite(gas) || gas < 0 || gas > 1000)
      errs.push("gas: gas budget must be between 0 and 1000 GNOT.");
    const ex = state.rewardExtras;
    if (ex.nftEnabled && ex.nftName.trim().length < 1)
      errs.push("rewards: an NFT reward needs a name.");
    if (ex.nftEnabled && ex.nftLink.trim() && !/^https:\/\/\S{1,500}$/.test(ex.nftLink.trim()))
      errs.push("rewards: NFT link must be an https:// URL.");
    if (ex.discordRoleEnabled && (!ex.discordServer.trim() || !ex.discordRole.trim()))
      errs.push("rewards: a Discord role reward needs a server and a role name.");
    if (ex.pointsEnabled) {
      const pts = Number(ex.points);
      if (!Number.isInteger(pts) || pts < 1 || pts > 1000000)
        errs.push("rewards: points must be a whole number between 1 and 1000000.");
    }
    if (state.eligibility.length > 10)
      errs.push("eligibility: at most 10 requirements.");
    state.eligibility.forEach((r) => {
      if (r.trim() && (r.trim().length < 3 || r.trim().length > 200))
        errs.push("eligibility: each requirement must be 3-200 characters.");
    });
    if (state.quests.length < 1 || state.quests.length > 20)
      errs.push("quests: a campaign needs 1-20 quests.");
    if (!state.quests.some((q) => q.required)) errs.push("quests: at least one quest must be required.");
    state.quests.forEach((q, i) => {
      const n = i + 1;
      if (q.title.trim().length < 3 || q.title.trim().length > 120)
        errs.push(`quest${n}: quest ${n} title must be 3-120 characters.`);
      if (q.description.trim().length < 3 || q.description.trim().length > 500)
        errs.push(`quest${n}: quest ${n} description must be 3-500 characters.`);
      const xp = Number(q.xpReward);
      if (!Number.isInteger(xp) || xp < 1 || xp > 10000)
        errs.push(`quest${n}: quest ${n} XP must be a whole number between 1 and 10000.`);
      const m = q.taskMeta;
      if (m.platform === "x" && !m.handle.trim())
        errs.push(`quest${n}: quest ${n} needs an X handle.`);
      if (
        (m.platform === "discord" || m.platform === "telegram" || m.platform === "link") &&
        !/^https:\/\/\S{1,500}$/.test(m.inviteUrl.trim())
      )
        errs.push(`quest${n}: quest ${n} needs an https:// link.`);
      if (m.platform === "discord" && m.requireRole && !m.roleName.trim())
        errs.push(`quest${n}: quest ${n} needs a role name when a role is required.`);
      const cfg = composeTaskConfig(q);
      if (cfg.length > 500) errs.push(`quest${n}: quest ${n} task config is at most 500 characters.`);
    });
    return errs;
  }

  function payload() {
    const ex = state.rewardExtras;
    const extras: Record<string, unknown> = {};
    if (ex.nftEnabled) {
      extras.nft = {
        name: ex.nftName.trim(),
        ...(ex.nftLink.trim() ? { link: ex.nftLink.trim() } : {}),
      };
    }
    if (ex.discordRoleEnabled) {
      extras.discordRole = { server: ex.discordServer.trim(), role: ex.discordRole.trim() };
    }
    if (ex.pointsEnabled) extras.points = Number(ex.points);
    return {
      projectName: state.projectName.trim() || undefined,
      projectDescription: state.projectDescription.trim() || undefined,
      projectLogo: state.projectLogo.trim() || undefined,
      projectBannerUrl: state.projectBannerUrl || undefined,
      projectBannerPosition: state.projectBannerPosition || undefined,
      creatorWallet: address,
      title: state.title.trim(),
      description: state.description.trim(),
      category: state.category,
      startDate: state.startDate,
      endDate: state.endDate,
      rewardPoolGnot: Number(state.rewardPoolGnot),
      rewardToken: state.rewardToken,
      rewardType: state.rewardType,
      rewardExtras: Object.keys(extras).length > 0 ? extras : undefined,
      eligibility: eligibilityLines.length > 0 ? eligibilityLines : undefined,
      winnerCount: Number(state.winnerCount),
      raffleFeeGnot: 1,
      feeDestination: "platform",
      gasBudgetGnot: Number(state.gasBudgetGnot) || 0,
      platformFeeMethod: state.platformFeeMethod,
      platformFeeUsd: feeUsd,
      platformFeeGnot: feeGnot ?? undefined,
      quests: state.quests.map((q) => ({
        title: q.title.trim(),
        description: q.description.trim(),
        taskType: q.taskType,
        verificationType: q.verificationType,
        required: q.required,
        xpReward: Number(q.xpReward),
        taskConfig: composeTaskConfig(q) || undefined,
        taskMeta: cleanTaskMeta(q),
      })),
    };
  }

  // After a campaign is saved or published, this same form still holds
  // that campaign (savedId points at it), so editing the fields and
  // saving again patches the old campaign instead of starting a new one.
  // Resetting here gives a truly blank form for the next quest.
  function resetForNew() {
    setState({ ...emptyBuilderState(), startDate: todayPlus(0), endDate: todayPlus(30) });
    setSavedId(null);
    setSavedStatus(null);
    setDone(false);
    setApiError(null);
    setErrors([]);
  }

  async function saveDraft(): Promise<string | null> {
    setApiError(null);
    const errs = validate();
    setErrors(errs);
    if (errs.length > 0) return null;
    setBusy("save");
    try {
      const url = savedId ? `/api/campaigns/${savedId}` : "/api/campaigns";
      const res = await fetch(url, {
        method: savedId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload()),
      });
      const data = await res.json();
      if (!res.ok) {
        setApiError(data.error ?? "Saving failed.");
        if (Array.isArray(data.details)) setErrors(data.details.map((d: string) => `server: ${d}`));
        return null;
      }
      setSavedId(data.campaign.id);
      setSavedStatus(data.campaign.status.toLowerCase());
      setDone(true);
      return data.campaign.id as string;
    } catch (e) {
      setApiError(`Saving failed: ${String(e)}`);
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    setApiError(null);
    // EVM gate: when the fee or the reward is paid on EVM, the
    // creator has to connect an EVM wallet first. Saving a draft
    // stays open without one, only publishing is blocked.
    if (needsEvm && !evmAddress) {
      setErrors([
        "evm: connect your EVM wallet below first. The fee and the reward pool are paid on EVM, so the quest cannot go live without a wallet connected.",
      ]);
      return;
    }
    // Publish always saves first, so the live quest is exactly
    // what the creator just previewed (create: POST, edit: PATCH).
    // Then the money moves: the creator pays the deposit + fee in
    // their wallet (Adena for GNOT, MetaMask for USDC/USDT), and
    // only after the payment is confirmed on-chain does the quest
    // go live. The server re-checks every payment before flipping
    // the status, so a failed or wrong payment never publishes.
    const id = await saveDraft();
    if (!id) return;
    setBusy("publish");
    try {
      const savedRes = await fetch(`/api/campaigns/${id}`);
      const savedData = (await savedRes.json().catch(() => ({}))) as {
        campaign?: Record<string, unknown>;
      };
      const c = savedData.campaign;
      if (!savedRes.ok || !c) {
        setApiError("Saved, but the quest could not be read back. Open it from the Creator dashboard and publish from there.");
        return;
      }
      const summary: PublishCampaignSummary = {
        id: String(c.id),
        rewardToken: (c.rewardToken as PublishCampaignSummary["rewardToken"]) ?? "GNOT",
        rewardPoolGnot: Number(c.rewardPoolGnot) || 0,
        platformFeeMethod: (c.platformFeeMethod as "GNOT" | "STABLE" | null) ?? null,
        platformFeeUsd: c.platformFeeUsd === null || c.platformFeeUsd === undefined ? null : Number(c.platformFeeUsd),
        platformFeeGnot: c.platformFeeGnot === null || c.platformFeeGnot === undefined ? null : Number(c.platformFeeGnot),
        gasBudgetGnot: Number(c.gasBudgetGnot) || 0,
        winnerCount: Number(c.winnerCount) || 50,
        endDate: String(c.endDate),
      };
      setApiError(null);
      // The Deposit may already be on-chain even when paying throws
      // (lost hash, duplicate Deposit refused by the realm). Do not
      // strand the campaign: send an empty proof and let the server
      // check the realm and recover it. When nothing was paid, the
      // server answers "pay first", so a real failure still shows.
      let proof: PublishProof;
      try {
        proof = await payForPublish(summary, {
          gnotAddress: address ?? "",
          evmAddress,
          evmNetworkId,
        });
      } catch {
        proof = {};
      }
      // The server only flips the quest live once the payment has
      // enough confirmations (12 on EVM). A fresh payment is mined
      // but unconfirmed for about 2 minutes, so retry the publish
      // call instead of stranding the quest as a draft: one click
      // ends live, the button stays on "Publishing..." meanwhile.
      let res: Response | null = null;
      let data: { error?: string; campaign?: { status?: string } } = {};
      for (let attempt = 0; attempt < 10; attempt++) {
        res = await fetch(`/api/campaigns/${id}/publish`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(proof),
        });
        data = (await res.json().catch(() => ({}))) as typeof data;
        if (res.ok) break;
        const stillConfirming =
          typeof data.error === "string" && data.error.includes("still confirming");
        if (!stillConfirming || attempt === 9) break;
        await new Promise((r) => setTimeout(r, 15000));
      }
      if (!res || !res.ok) {
        setApiError(data.error ?? "Publishing failed.");
        return;
      }
      setSavedStatus(data.campaign?.status?.toLowerCase() ?? "");
      setDone(true);
    } catch (e) {
      setApiError(e instanceof Error ? e.message : `Publishing failed: ${String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  // Banner upload: the preview shows instantly from a temporary
  // object URL, then swaps in the downscaled JPEG data URL once it
  // is ready. A failed upload keeps the old banner and shows an
  // error, it never blanks the preview.
  async function onBannerFile(file: File | undefined) {
    setBannerError(null);
    if (!file) return;
    if (!isUploadableImage(file)) {
      setBannerError("Banner must be a JPEG, PNG, or WebP image.");
      return;
    }
    const prev = state.projectBannerUrl;
    const tmpUrl = URL.createObjectURL(file);
    set("projectBannerUrl", tmpUrl);
    try {
      const dataUrl = await downscaleBanner(file);
      set("projectBannerUrl", dataUrl);
    } catch (e) {
      set("projectBannerUrl", prev);
      setBannerError(
        e instanceof Error ? e.message : "That file could not be read as an image."
      );
    } finally {
      URL.revokeObjectURL(tmpUrl);
    }
  }

  const updateQuest = (i: number, patch: Partial<BuilderQuest>) => {
    set(
      "quests",
      state.quests.map((q, j) => (j === i ? { ...q, ...patch } : q))
    );
  };

  const updateMeta = (i: number, patch: Partial<BuilderTaskMeta>) => {
    updateQuest(i, { taskMeta: { ...state.quests[i].taskMeta, ...patch } });
  };

  const locked = mode === "edit" && initial !== null && initial.status.toUpperCase() !== "DRAFT";

  // ---- Wallet gate -------------------------------------------------------
  if (!address) {
    return (
      <div>
        <TopNav title="Create quest" subtitle="Fill it in and publish it live" />
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Connect your wallet first</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm leading-relaxed text-ink-soft">
              Campaigns belong to the wallet that creates them. Connect with Adena (Gno address is your
              creator identity). No wallet, no campaign.
            </p>
            {installed ? (
              <Button onClick={connect} disabled={connecting}>
                {connecting ? "Connecting…" : "Connect Adena"}
              </Button>
            ) : (
              <Button asChild>
                <a href="https://adena.app/" target="_blank" rel="noreferrer">
                  Install Adena
                </a>
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (locked) {
    return (
      <div>
        <TopNav title="Create quest" subtitle="This campaign can no longer be edited" />
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Editing is locked</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm leading-relaxed text-ink-soft">
              This campaign is <span className="font-bold text-orange-700">{initial?.status}</span>. Only drafts can be edited.
              Reward rules cannot change once a campaign leaves draft, so proofers can trust what they joined.
            </p>
            <Button asChild>
              <Link href={`/campaigns/${initial?.id}`}>View campaign</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- One-page form -------------------------------------------------------
  return (
    <div>
      <TopNav
        title={mode === "create" ? "Create quest" : "Edit quest"}
        subtitle="Fill it in and publish it live"
      />

      {done && savedId && (
        <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border-2 border-ink bg-emerald-400 p-4 shadow-[4px_4px_0_#111111]">
          <CheckCircle2 className="size-6 shrink-0" />
          <p className="flex-1 text-sm font-bold">
            {savedStatus === "active"
              ? "Published. It is live now."
              : "Draft saved."}
          </p>
          <Button variant="outline" size="sm" asChild>
            <Link href={`/campaigns/${savedId}`}>View on Quests</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/creator">Creator dashboard</Link>
          </Button>
          <Button variant="outline" size="sm" onClick={resetForNew}>
            Create a new quest
          </Button>
        </div>
      )}

      {apiError && (
        <div className="mt-6 flex items-start gap-2 rounded-xl border-2 border-ink bg-rose-400 p-4 text-sm font-bold shadow-[4px_4px_0_#111111]">
          <TriangleAlert className="mt-0.5 size-5 shrink-0" />
          <span>{apiError}</span>
        </div>
      )}

      {errors.length > 0 && (
        <div className="mt-6 rounded-xl border-2 border-ink bg-amber-300 p-4 shadow-[4px_4px_0_#111111]">
          <p className="flex items-center gap-2 font-bold">
            <TriangleAlert className="size-5" /> Fix these before saving:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm font-medium">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}


      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          {/* Quest info */}
            <Card>
              <CardHeader>
                <CardTitle>Quest info</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className={labelCls()} htmlFor="c-project-name">Project name</label>
                  <Input
                    id="c-project-name"
                    value={state.projectName}
                    onChange={(e) => set("projectName", e.target.value)}
                    placeholder="e.g. GnoBuilders"
                  />
                  {errorText(errors, "projectName") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "projectName")}</p>}
                  <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                    The profile proofers see on your quest. Leave it empty to use the quest title.
                  </p>
                </div>
                <div>
                  <label className={labelCls()} htmlFor="c-project-desc">Project description</label>
                  <Textarea
                    id="c-project-desc"
                    value={state.projectDescription}
                    onChange={(e) => set("projectDescription", e.target.value)}
                    placeholder="What does your project do? (10-500 characters)"
                  />
                  {errorText(errors, "projectDescription") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "projectDescription")}</p>}
                </div>
                <div>
                  <label className={labelCls()} htmlFor="c-project-logo">Logo URL (optional)</label>
                  <Input
                    id="c-project-logo"
                    value={state.projectLogo}
                    onChange={(e) => set("projectLogo", e.target.value)}
                    placeholder="https://…"
                  />
                  {errorText(errors, "projectLogo") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "projectLogo")}</p>}
                </div>
                <div>
                  <span className={labelCls()}>Project banner (optional)</span>
                  <input
                    ref={bannerInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      void onBannerFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" type="button" onClick={() => bannerInputRef.current?.click()}>
                      <Plus /> {state.projectBannerUrl ? "Change banner" : "Upload banner"}
                    </Button>
                    {state.projectBannerUrl && (
                      <Button size="sm" variant="ghost" type="button" onClick={() => { set("projectBannerUrl", ""); setBannerError(null); }}>
                        Remove banner
                      </Button>
                    )}
                  </div>
                  {bannerError && <p className="mt-1 text-sm font-bold text-rose-600">{bannerError}</p>}
                  {state.projectBannerUrl ? (
                    <>
                      <img
                        src={state.projectBannerUrl}
                        alt="Project banner preview"
                        className="mt-2 aspect-video w-full rounded-lg border-2 border-ink object-cover"
                        style={{ objectPosition: state.projectBannerPosition }}
                      />
                      <div className="mt-2">
                        <span className="text-xs font-bold uppercase tracking-wide text-ink-soft">
                          Banner position
                        </span>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          {[
                            { label: "Top", y: 0 },
                            { label: "Center", y: 50 },
                            { label: "Bottom", y: 100 },
                          ].map((p) => (
                            <Button
                              key={p.label}
                              type="button"
                              size="sm"
                              variant={bannerY === p.y ? "default" : "outline"}
                              onClick={() => setBannerY(p.y)}
                            >
                              {p.label}
                            </Button>
                          ))}
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            value={bannerY}
                            onChange={(e) => setBannerY(Number(e.target.value))}
                            aria-label="Banner position, top to bottom"
                            className="min-w-32 flex-1 accent-orange-600"
                          />
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                          The preview above is exactly how the banner looks on the quest card. Slide it to
                          keep the important part in frame.
                        </p>
                      </div>
                    </>
                  ) : (
                    <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                      Best size 1200 x 675 px (16:9). Other sizes are cropped to fit, use Banner position to adjust what shows. JPEG, PNG, or WebP. It is shrunk in your browser before saving.
                    </p>
                  )}
                </div>
                <div>
                  <label className={labelCls()} htmlFor="c-title">Title</label>
                  <Input
                    id="c-title"
                    value={state.title}
                    onChange={(e) => set("title", e.target.value)}
                    placeholder="e.g. Gno Realms Bootcamp"
                  />
                  {errorText(errors, "title") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "title")}</p>}
                </div>
                <div>
                  <label className={labelCls()} htmlFor="c-desc">Description (optional)</label>
                  <Textarea
                    id="c-desc"
                    value={state.description}
                    onChange={(e) => set("description", e.target.value)}
                    placeholder="What do proofers do, and what can they win? (optional, 10-2000 characters)"
                  />
                  {errorText(errors, "description") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "description")}</p>}
                </div>
                <div>
                  <span className={labelCls()}>Category</span>
                  <div className="flex flex-wrap gap-2">
                    {CAMPAIGN_CATEGORIES.map((cat) => (
                      <Button
                        key={cat}
                        type="button"
                        size="sm"
                        variant={state.category === cat ? "default" : "outline"}
                        onClick={() => set("category", cat)}
                        className={cn(state.category === cat && "shadow-[3px_3px_0_#111111]")}
                      >
                        {cat}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelCls()} htmlFor="c-start">Start date</label>
                    <Input
                      id="c-start"
                      type="date"
                      value={state.startDate}
                      onChange={(e) => set("startDate", e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={labelCls()} htmlFor="c-end">End date</label>
                    <Input
                      id="c-end"
                      type="date"
                      value={state.endDate}
                      onChange={(e) => set("endDate", e.target.value)}
                    />
                    {errorText(errors, "endDate") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "endDate")}</p>}
                  </div>
                </div>
              </CardContent>
            </Card>

          {/* Reward */}
            <Card>
              <CardHeader>
                <CardTitle>Reward</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelCls()} htmlFor="c-winners">
                      Winners{state.rewardToken === "WHITELIST" ? " (spots)" : ""}
                    </label>
                    <Input
                      id="c-winners"
                      type="number"
                      min={1}
                      max={1000}
                      value={state.winnerCount}
                      onChange={(e) => set("winnerCount", e.target.value)}
                    />
                    {errorText(errors, "winners") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "winners")}</p>}
                    <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                      {state.rewardToken === "WHITELIST"
                        ? "How many whitelist spots the draw hands out."
                        : eachWinner
                          ? `The pool splits between ${Number(state.winnerCount) || 50} winners, ${eachWinner} each.`
                          : "How many winners split the pool."}
                    </p>
                  </div>
                  <div>
                    <label className={labelCls()} htmlFor="c-gas">Gas budget (GNOT)</label>
                    <Input
                      id="c-gas"
                      type="number"
                      min={0}
                      max={1000}
                      step="any"
                      value={state.gasBudgetGnot}
                      onChange={(e) => set("gasBudgetGnot", e.target.value)}
                    />
                    {errorText(errors, "gas") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "gas")}</p>}
                    <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                      Gas is sponsored while this lasts, about 1 GNOT per completer. 0 means proofers pay
                      their own gas.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

          {/* Tasks */}
            <Card>
              <CardHeader>
                <CardTitle>
                  Tasks · {state.quests.length} quest{state.quests.length === 1 ? "" : "s"} · {totalXp} XP total
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {state.quests.map((q, i) => (
                  <div key={i} className="space-y-3 rounded-xl border-2 border-ink bg-cream p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-display text-lg uppercase tracking-wide">Task {i + 1}</p>
                      <div className="flex items-center gap-2">
                        <label className="flex cursor-pointer items-center gap-1.5 text-sm font-bold">
                          <input
                            type="checkbox"
                            checked={q.required}
                            onChange={(e) => updateQuest(i, { required: e.target.checked })}
                            className="size-4 accent-orange-500"
                          />
                          Required
                        </label>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={state.quests.length <= 1}
                          onClick={() => set("quests", state.quests.filter((_, j) => j !== i))}
                          title="Remove task"
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                    <div>
                      <label className={labelCls()} htmlFor={`q${i}-title`}>Title</label>
                      <Input
                        id={`q${i}-title`}
                        value={q.title}
                        onChange={(e) => updateQuest(i, { title: e.target.value })}
                        placeholder="e.g. Follow @project on X"
                      />
                      {errorText(errors, `quest${i + 1}`) && (
                        <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, `quest${i + 1}`)}</p>
                      )}
                    </div>
                    <div>
                      <label className={labelCls()} htmlFor={`q${i}-desc`}>Description</label>
                      <Textarea
                        id={`q${i}-desc`}
                        value={q.description}
                        onChange={(e) => updateQuest(i, { description: e.target.value })}
                        placeholder="Exactly what must the proofer do?"
                      />
                    </div>
                    <div>
                      <span className={labelCls()}>Task type</span>
                      <div className="flex flex-wrap gap-2">
                        {TASK_TYPES.map((t) => (
                          <Button
                            key={t.value}
                            type="button"
                            size="sm"
                            variant={q.taskType === t.value ? "default" : "outline"}
                            onClick={() => updateQuest(i, { taskType: t.value })}
                            title={t.hint}
                            className={cn(q.taskType === t.value && "shadow-[3px_3px_0_#111111]")}
                          >
                            {t.label}
                          </Button>
                        ))}
                      </div>
                      <p className="mt-1 text-xs text-ink-soft">
                        {TASK_TYPES.find((t) => t.value === q.taskType)?.hint}
                      </p>
                    </div>
                    <div>
                      <span className={labelCls()}>Platform</span>
                      <div className="flex flex-wrap gap-2">
                        {PLATFORMS.map((p) => (
                          <Button
                            key={p.value}
                            type="button"
                            size="sm"
                            variant={q.taskMeta.platform === p.value ? "default" : "outline"}
                            onClick={() => updateMeta(i, { platform: p.value })}
                            className={cn(q.taskMeta.platform === p.value && "shadow-[3px_3px_0_#111111]")}
                          >
                            {p.label}
                          </Button>
                        ))}
                      </div>
                    </div>
                    {q.taskMeta.platform === "x" && (
                      <div>
                        <label className={labelCls()} htmlFor={`q${i}-handle`}>X handle</label>
                        <Input
                          id={`q${i}-handle`}
                          value={q.taskMeta.handle}
                          onChange={(e) => updateMeta(i, { handle: e.target.value })}
                          placeholder="@project"
                        />
                        <p className="mt-1 text-xs text-ink-soft">
                          Proofers follow https://x.com/{q.taskMeta.handle.replace(/^@/, "") || "…"}.
                        </p>
                      </div>
                    )}
                    {q.taskMeta.platform === "discord" && (
                      <div className="space-y-3">
                        <div>
                          <label className={labelCls()} htmlFor={`q${i}-invite`}>Discord invite link</label>
                          <Input
                            id={`q${i}-invite`}
                            value={q.taskMeta.inviteUrl}
                            onChange={(e) => updateMeta(i, { inviteUrl: e.target.value })}
                            placeholder="https://discord.gg/…"
                          />
                        </div>
                        <div>
                          <label className={labelCls()} htmlFor={`q${i}-server`}>Server name</label>
                          <Input
                            id={`q${i}-server`}
                            value={q.taskMeta.serverName}
                            onChange={(e) => updateMeta(i, { serverName: e.target.value })}
                            placeholder="e.g. Gno.land"
                          />
                        </div>
                      </div>
                    )}
                    {q.taskMeta.platform === "telegram" && (
                      <div>
                        <label className={labelCls()} htmlFor={`q${i}-invite`}>Telegram invite link</label>
                        <Input
                          id={`q${i}-invite`}
                          value={q.taskMeta.inviteUrl}
                          onChange={(e) => updateMeta(i, { inviteUrl: e.target.value })}
                          placeholder="https://t.me/…"
                        />
                      </div>
                    )}
                    {q.taskMeta.platform === "link" && (
                      <div>
                        <label className={labelCls()} htmlFor={`q${i}-invite`}>Link</label>
                        <Input
                          id={`q${i}-invite`}
                          value={q.taskMeta.inviteUrl}
                          onChange={(e) => updateMeta(i, { inviteUrl: e.target.value })}
                          placeholder="https://…"
                        />
                      </div>
                    )}
                    {q.taskMeta.platform === "other" && (
                      <div>
                        <label className={labelCls()} htmlFor={`q${i}-config`}>
                          How it is checked (optional)
                        </label>
                        <Input
                          id={`q${i}-config`}
                          value={q.taskConfig}
                          onChange={(e) => updateQuest(i, { taskConfig: e.target.value })}
                          placeholder="e.g. Paste the link as proof"
                        />
                      </div>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <span className={labelCls()}>Verification</span>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={q.verificationType === "AUTOMATIC" ? "default" : "outline"}
                            onClick={() => updateQuest(i, { verificationType: "AUTOMATIC" })}
                          >
                            Automatic
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={q.verificationType === "MANUAL" ? "default" : "outline"}
                            onClick={() => updateQuest(i, { verificationType: "MANUAL" })}
                          >
                            Manual review
                          </Button>
                        </div>
                        {q.verificationType === "AUTOMATIC" && (
                          <p className="mt-2 text-xs text-ink-soft">
                            {q.taskMeta.platform === "x" || /x\.com|twitter\.com/.test(q.taskConfig)
                              ? "Automatic check: we check the follow on X when the proofer clicks Verify. They need their X account connected in Settings."
                              : q.taskMeta.platform === "discord"
                                ? "Automatic check: we check the server membership on Discord when the proofer clicks Verify. They need their Discord account connected in Settings."
                                : q.taskMeta.platform === "link" || q.taskMeta.platform === "other"
                                  ? "Automatic check: verified as soon as the proofer clicks Verify."
                                  : "Automatic only works for X follows, Discord joins, and website visits for now. Other quests go to manual review."}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className={labelCls()} htmlFor={`q${i}-xp`}>XP reward</label>
                        <Input
                          id={`q${i}-xp`}
                          type="number"
                          min={1}
                          max={10000}
                          value={q.xpReward}
                          onChange={(e) => updateQuest(i, { xpReward: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  disabled={state.quests.length >= 20}
                  onClick={() => set("quests", [...state.quests, emptyQuest()])}
                >
                  <Plus /> Add task ({state.quests.length}/20)
                </Button>
              </CardContent>
          {/* Deposit reward pool: the only place the pool amount is set */}
            <Card>
              <CardHeader>
                <CardTitle>Deposit reward pool</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div>
                  <span className={labelCls()}>Reward token</span>
                  <div className="flex flex-wrap gap-2">
                    {(["GNOT", "USDC", "USDT", "WHITELIST"] as const).map((t) => (
                      <Button
                        key={t}
                        type="button"
                        size="sm"
                        variant={state.rewardToken === t ? "default" : "outline"}
                        onClick={() => {
                          set("rewardToken", t);
                          if (t === "WHITELIST") set("rewardPoolGnot", "0");
                        }}
                        className={cn(state.rewardToken === t && "shadow-[3px_3px_0_#111111]")}
                      >
                        {t === "WHITELIST" ? "Whitelist" : t}
                      </Button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-ink-soft">
                    {state.rewardToken === "WHITELIST"
                      ? "Whitelist reward: winners get a spot on the list, no token pool."
                      : "Winners share this pool at the draw."}
                  </p>
                </div>
                <div>
                  <label className={labelCls()} htmlFor="c-pool">
                    Deposit amount{state.rewardToken === "WHITELIST" ? "" : ` (${state.rewardToken})`}
                  </label>
                  <Input
                    id="c-pool"
                    type="number"
                    min={0}
                    step="any"
                    value={state.rewardPoolGnot}
                    disabled={state.rewardToken === "WHITELIST"}
                    onChange={(e) => set("rewardPoolGnot", e.target.value)}
                  />
                  {errorText(errors, "pool") && <p className="mt-1 text-sm font-bold text-rose-600">{errorText(errors, "pool")}</p>}
                  {state.rewardToken !== "WHITELIST" && (
                    <p className="mt-1 text-xs font-bold">
                      {state.rewardToken === "GNOT" ? "Minimum 100 GNOT per quest." : "Minimum $100 per quest."}
                    </p>
                  )}
                  <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                    {state.rewardToken === "WHITELIST"
                      ? "No pool for a whitelist reward."
                      : depositUsd === null
                        ? priceFailed
                          ? "Live price unavailable right now, the $ estimate shows once KuCoin answers."
                          : "Loading the live price…"
                        : `About $${depositUsd.toFixed(2)} at the live price${gnotPrice?.stale ? " (last known price)" : ""}.`}
                  </p>
                </div>
                <div>
                  <span className={labelCls()}>Platform fee</span>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => set("platformFeeMethod", "STABLE")}
                      className={cn(
                        "rounded-lg border-2 border-ink p-3 text-left transition-all",
                        state.platformFeeMethod === "STABLE"
                          ? "bg-orange-500 shadow-[3px_3px_0_#111111]"
                          : "bg-white hover:bg-cream"
                      )}
                    >
                      <p className="font-bold">USDC / USDT on EVM</p>
                      <p className="mt-0.5 text-sm font-bold">$15</p>
                      <p className="mt-0.5 text-sm text-ink-soft">Pay $15 in USDC or USDT.</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => set("platformFeeMethod", "GNOT")}
                      className={cn(
                        "rounded-lg border-2 border-ink p-3 text-left transition-all",
                        state.platformFeeMethod === "GNOT"
                          ? "bg-orange-500 shadow-[3px_3px_0_#111111]"
                          : "bg-white hover:bg-cream"
                      )}
                    >
                      <p className="font-bold">GNOT</p>
                      <p className="mt-0.5 text-sm font-bold">$15</p>
                      <p className="mt-0.5 text-sm text-ink-soft">Pay 15 GNOT. 1 GNOT counts as $1.</p>
                    </button>
                  </div>
                </div>
                <div className="flex items-baseline justify-between gap-4 rounded-lg border-2 border-ink bg-cream px-3 py-2">
                  <span className="text-sm font-bold">Total to prepare</span>
                  <span className="text-right text-sm font-bold">
                    {totalUsd === null
                      ? "Shows once the live price loads."
                      : `About $${totalUsd.toFixed(2)}`}
                  </span>
                </div>
                {needsEvm && (
                  <div className="space-y-3 rounded-lg border-2 border-ink bg-white p-3">
                    <span className={labelCls()}>EVM wallet</span>
                    <p className="text-xs leading-relaxed text-ink-soft">
                      The fee and the reward pool are paid on EVM, so connect the wallet that will pay.
                      Connecting only checks your balance. The payment itself happens when you publish.
                    </p>
                    <div>
                      <span className={labelCls()}>Network</span>
                      <div className="flex flex-wrap gap-2">
                        {EVM_NETWORKS.map((n) => (
                          <Button
                            key={n.id}
                            type="button"
                            size="sm"
                            variant={evmNetworkId === n.id ? "default" : "outline"}
                            onClick={() => {
                              setEvmNetworkId(n.id);
                              setEvmChainNote(null);
                            }}
                            className={cn(evmNetworkId === n.id && "shadow-[3px_3px_0_#111111]")}
                          >
                            {n.label}
                            {n.testnet ? " · testnet" : ""}
                          </Button>
                        ))}
                      </div>
                      {evmNetwork.testnet && (
                        <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                          Testnet money has no value. Get test USDC from the Circle faucet, then try a
                          USDC reward pool on {evmNetwork.label}.
                        </p>
                      )}
                    </div>
                    {evmAddress === null ? (
                      <div className="space-y-2">
                        <Button type="button" onClick={() => void connectEvm()} disabled={evmConnecting}>
                          {evmConnecting ? "Connecting…" : "Connect EVM wallet"}
                        </Button>
                        {evmError && <p className="text-sm font-bold text-rose-600">{evmError}</p>}
                        {errorText(errors, "evm") && (
                          <p className="text-sm font-bold text-rose-600">{errorText(errors, "evm")}</p>
                        )}
                        <p className="text-xs leading-relaxed text-ink-soft">
                          You cannot publish until an EVM wallet is connected.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-emerald-400 px-2 py-0.5 text-sm font-bold">
                            {shortEvmAddress(evmAddress)}
                          </span>
                          <span className="text-xs text-ink-soft">on {evmNetwork.label}</span>
                          <Button type="button" variant="outline" size="sm" onClick={disconnectEvm}>
                            Disconnect
                          </Button>
                        </div>
                        {evmChainNote && (
                          <p className="text-xs leading-relaxed text-ink-soft">{evmChainNote}</p>
                        )}
                        {evmBoundMismatch && (
                          <p className="text-sm font-bold text-rose-600">
                            This is not the EVM wallet bound in Settings ({shortEvmAddress(boundEvm ?? "")}).
                            The bound wallet is the one your profile shows.
                          </p>
                        )}
                        {evmBalancesLoading ? (
                          <p className="text-sm text-ink-soft">Reading balances from {evmNetwork.label}…</p>
                        ) : (
                          <div className="space-y-1 text-sm">
                            {evmNetwork.tokens.map((t) => {
                              const bal = evmBalances[t.symbol];
                              const needPool = state.rewardToken === t.symbol ? evmPoolNeeded : 0;
                              return (
                                <p key={t.symbol}>
                                  <span className="font-bold">{t.symbol}:</span>{" "}
                                  {bal === null || bal === undefined
                                    ? "could not be read"
                                    : bal.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                                  {needPool > 0 && (
                                    <span className="text-ink-soft">
                                      {" "}
                                      (reward pool needs {needPool.toLocaleString("en-US")})
                                    </span>
                                  )}
                                  {state.platformFeeMethod === "STABLE" && (
                                    <span className="text-ink-soft"> (the $15 fee can be paid in this token)</span>
                                  )}
                                </p>
                              );
                            })}
                            {evmNetwork.id === "eth-sepolia" && (
                              <p>
                                <span className="font-bold">ETH:</span>{" "}
                                {evmBalances.ETH === null || evmBalances.ETH === undefined
                                  ? "could not be read"
                                  : evmBalances.ETH.toLocaleString("en-US", { maximumFractionDigits: 4 })}{" "}
                                <span className="text-ink-soft">(for gas later, no amount needed now)</span>
                              </p>
                            )}
                            {evmBalancesFailed && (
                              <p className="text-xs leading-relaxed text-ink-soft">
                                Some balances could not be read from {evmNetwork.label} right now. The
                                amounts above are still what you have to prepare.
                              </p>
                            )}
                            {evmRewardUnavailable && (
                              <p className="font-bold text-rose-600">
                                {state.rewardToken} has no official contract on {evmNetwork.label}, so the
                                balance cannot be checked here. Pick USDC, or switch to Base to use{" "}
                                {state.rewardToken}.
                              </p>
                            )}
                            {evmRewardShort && !evmRewardUnavailable && (
                              <p className="font-bold text-rose-600">
                                Your {state.rewardToken} balance is below the reward pool (
                                {evmPoolNeeded.toLocaleString("en-US")}). Top it up before paying.
                              </p>
                            )}
                            {state.platformFeeMethod === "STABLE" && !evmFeeCovered && !evmBalancesFailed && (
                              <p className="font-bold text-rose-600">
                                {evmNetwork.tokens.length === 1
                                  ? `The $15 fee needs $15 in USDC on ${evmNetwork.label}. Your USDC balance does not cover it yet.`
                                  : `The $15 fee needs $15 in USDC or USDT on ${evmNetwork.label}. Neither balance covers it yet.`}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <p className="text-xs leading-relaxed text-ink-soft">
                  Publishing moves the money now. Your wallet asks you to approve the deposit and the
                  fee, then the quest goes live once the payment is confirmed on-chain.
                </p>
              </CardContent>
            </Card>
            </Card>
        </div>

        {/* Preview + actions */}
        <div className="xl:col-span-2">
          <div className="sticky top-6 space-y-5">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Eye className="size-5" /> Live preview
                </CardTitle>
              </CardHeader>
              <CardContent>
                <CampaignCard campaign={preview} />
                <p className="mt-3 text-xs leading-relaxed text-ink-soft">
                  This is exactly how the campaign card looks on Quests. The full detail page previews the
                  same data after you save.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Publish</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm leading-relaxed text-ink-soft">
                  Publishing pays the deposit and the fee from your wallet first, then puts the quest
                  live once the payment is confirmed.
                </p>
                <Button variant="dark" onClick={() => void publish()} disabled={busy !== null} className="w-full">
                  <Send /> {busy === "publish" ? "Publishing…" : "Publish"}
                </Button>
                {needsEvm && evmAddress === null && (
                  <p className="text-xs leading-relaxed text-ink-soft">
                    Connect your EVM wallet in the Deposit section first, then publish.
                  </p>
                )}
                <Button variant="ghost" asChild className="w-full">
                  <Link href="/creator">Back to Creator dashboard</Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
