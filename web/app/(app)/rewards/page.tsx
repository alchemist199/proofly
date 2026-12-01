"use client";

// Reward Center: only rewards you have NOT claimed yet. A reward you
// already claimed leaves this list and shows up under Claim history.
// Every win has 14 days to claim, counted from the draw date. Past
// that, the reward expires and goes back to Proofly.
// How claiming pays depends on the reward:
// - GNOT: the winner claims on-chain in Adena first, then the claim
//   turns Paid with the real transaction hash.
// - USDC/USDT: the pool sits in the platform wallet, so the winner
//   cannot pull it. Claiming records a payout instruction (your bound
//   EVM address, amount, token, network); the platform sends it, and
//   the claim turns Paid once the transfer is verified on-chain.
// - Whitelist: no money moves. Claiming records the spot as granted.
// A claim never says paid for a payout that did not move.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Gift, Wallet } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import ConnectWallet from "@/components/wallet/ConnectWallet";
import TopNav from "@/components/layout/TopNav";
import { getJoinedCampaignIds } from "@/components/campaign/JoinButton";
import { doRealmCall } from "@/lib/adena";
import { loadBindings } from "@/lib/bindings";
import { buildClaimCall } from "@/lib/realm";
import {
  CLAIM_WINDOW_DAYS,
  claimDeadlineIso,
  daysLeftUntil,
  formatClaimDate,
  perWinnerAmount,
  SEED_CAMPAIGNS,
  winnersText,
} from "@/lib/seed";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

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
  drawnAt: string | null;
  evmChainId: number | null;
}

interface HunterClaim {
  id: string;
  campaignId: string;
  campaignTitle: string;
  rewardAmountGnot: number;
  rewardToken: string;
  status: string;
  createdAt: string;
  transactionHash: string | null;
  payoutEvmAddress: string | null;
  payoutToken: string | null;
  payoutChainId: number | null;
}

function networkLabel(chainId: number | null): string {
  if (chainId === 84532) return "Base Sepolia";
  if (chainId === 11155111) return "Ethereum Sepolia";
  return "the payout network";
}

function claimStatusText(claim: HunterClaim): string {
  if (claim.status === "PAID") return "Paid";
  if (claim.status === "FAILED") return "Failed";
  if (claim.payoutEvmAddress) return "Waiting for payout";
  return "Claim requested";
}

export default function RewardsPage() {
  const { address } = useWallet();
  const [joined, setJoined] = useState<HunterCampaign[]>([]);
  const [claims, setClaims] = useState<HunterClaim[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [noDb, setNoDb] = useState(false);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [verifyTx, setVerifyTx] = useState<Record<string, string>>({});
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!address) {
      setJoined([]);
      setClaims([]);
      setLoaded(true);
      return;
    }
    try {
      const res = await fetch(`/api/hunter/${encodeURIComponent(address)}`);
      if (res.status === 503) {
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
            drawnAt: null,
            evmChainId: null,
          }))
        );
        setClaims([]);
        setLoaded(true);
        return;
      }
      setNoDb(false);
      if (res.ok) {
        const data = (await res.json()) as { joined?: HunterCampaign[]; claims?: HunterClaim[] };
        setJoined(data.joined ?? []);
        setClaims(data.claims ?? []);
      }
    } catch {
      // Offline: keep the empty state, don't crash the page.
    }
    setLoaded(true);
  }, [address]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function claim(c: HunterCampaign) {
    if (!address || claiming) return;
    setClaimError(null);
    setClaiming(c.campaignId);
    try {
      const body: Record<string, unknown> = { walletAddress: address };
      // GNOT rewards are claimed on-chain: Adena opens the Claim call
      // first, then the hash goes to the server for checking. A failed
      // or cancelled claim in Adena never reaches the server.
      if (c.rewardToken === "GNOT") {
        const result = await doRealmCall(buildClaimCall(address, c.campaignId));
        if (!result.txHash) {
          setClaimError("Adena ran the claim but did not return its hash. Try again.");
          return;
        }
        body.txHash = result.txHash;
      }
      // USDC/USDT rewards are paid by the platform to the winner's
      // bound EVM address. Without a bound address there is nowhere
      // for the payout to go.
      if (c.rewardToken === "USDC" || c.rewardToken === "USDT") {
        const bound = loadBindings(address).evm?.address ?? null;
        if (!bound) {
          setClaimError("Bind your EVM wallet in Settings first, so the payout has an address to go to.");
          return;
        }
        body.evmAddress = bound;
        if (c.evmChainId) body.evmChainId = c.evmChainId;
      }
      const res = await fetch(`/api/campaigns/${encodeURIComponent(c.campaignId)}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setClaimError(data.error ?? "The claim did not go through. Try again.");
        return;
      }
      await refresh();
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : "The claim did not go through. Try again.");
    } finally {
      setClaiming(null);
    }
  }

  // Anyone can submit a payout hash for a waiting USDC/USDT claim.
  // The server verifies the transfer on-chain and only then flips the
  // claim to Paid.
  async function verifyPayout(claim: HunterClaim) {
    const txHash = (verifyTx[claim.id] ?? "").trim();
    if (!txHash) {
      setVerifyError("Paste the payout transaction hash first.");
      return;
    }
    setVerifyError(null);
    setVerifying(claim.id);
    try {
      const res = await fetch(
        `/api/campaigns/${encodeURIComponent(claim.campaignId)}/claim/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ txHash }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setVerifyError(data.error ?? "That payout could not be checked. Try again.");
        return;
      }
      await refresh();
    } catch {
      setVerifyError("That payout could not be checked. Try again.");
    } finally {
      setVerifying(null);
    }
  }

  if (!address) {
    return (
      <div>
        <TopNav title="Reward Center" subtitle="Rewards you have not claimed yet" />
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Connect your wallet to start</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="flex items-start gap-2 text-sm leading-relaxed text-ink-soft">
              <Wallet className="mt-0.5 size-4 shrink-0" />
              Your Adena wallet address is your proofer identity. Connect to see your rewards.
            </p>
            <ConnectWallet />
          </CardContent>
        </Card>
      </div>
    );
  }

  const claimedIds = new Set(claims.map((c) => c.campaignId));
  const wins = joined.filter((c) => c.winnersAnnounced && c.isWinner);
  const toClaim = wins.filter((c) => {
    if (claimedIds.has(c.campaignId)) return false;
    const deadline = claimDeadlineIso(c.drawnAt);
    const left = daysLeftUntil(deadline);
    return left === null || left >= 0;
  });
  const expired = wins.filter((c) => {
    if (claimedIds.has(c.campaignId)) return false;
    const left = daysLeftUntil(claimDeadlineIso(c.drawnAt));
    return left !== null && left < 0;
  });

  return (
    <div>
      <TopNav title="Reward Center" subtitle="Rewards you have not claimed yet" />

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Gift className="size-5 text-orange-600" /> Rewards to claim
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!loaded ? (
            <p className="text-sm text-ink-soft">Loading…</p>
          ) : toClaim.length === 0 ? (
            <p className="text-sm leading-relaxed text-ink-soft">
              Nothing to claim right now. Wins show up here after the draw, and you have 14 days from
              the draw date to claim them.
            </p>
          ) : (
            <ul className="space-y-3">
              {toClaim.map((c) => {
                const deadline = claimDeadlineIso(c.drawnAt);
                const left = daysLeftUntil(deadline);
                const amount = perWinnerAmount({
                  rewardPoolGnot: c.rewardPoolGnot,
                  rewardToken: c.rewardToken as "GNOT" | "USDC" | "USDT" | "WHITELIST",
                  winnerCount: c.winnerCount,
                });
                return (
                  <li
                    key={c.campaignId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-ink bg-cream p-3"
                  >
                    <div>
                      <p className="font-bold">{c.title}</p>
                      <p className="text-xs text-ink-soft">
                        {amount ?? "Whitelist spot"} · {c.projectName}
                      </p>
                      {deadline && (
                        <p className="mt-1 text-sm font-bold">
                          Claim before {formatClaimDate(deadline)}
                          {left !== null && ` · ${left} ${left === 1 ? "day" : "days"} left`}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={claiming === c.campaignId}
                      onClick={() => void claim(c)}
                      className="rounded-lg border-2 border-ink bg-orange-500 px-4 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400 disabled:opacity-50"
                    >
                      {claiming === c.campaignId ? "Claiming…" : "Claim"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {claimError && (
            <p className="mt-3 rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
              {claimError}
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-ink-soft">
            {`GNOT rewards are claimed on-chain in Adena and show as paid once the transaction is confirmed. USDC and USDT rewards are sent by the platform to your bound EVM wallet; a claim shows as paid only once the transfer lands on-chain. Whitelist spots are granted when you claim, no payment is involved.`}
          </p>
        </CardContent>
      </Card>

      {expired.length > 0 && (
        <Card className="mt-5">
          <CardHeader>
            <CardTitle>Expired</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {expired.map((c) => {
                const deadline = claimDeadlineIso(c.drawnAt);
                const amount = perWinnerAmount({
                  rewardPoolGnot: c.rewardPoolGnot,
                  rewardToken: c.rewardToken as "GNOT" | "USDC" | "USDT" | "WHITELIST",
                  winnerCount: c.winnerCount,
                });
                return (
                  <li
                    key={c.campaignId}
                    className="rounded-lg border-2 border-ink bg-cream p-3"
                  >
                    <p className="font-bold">{c.title}</p>
                    <p className="text-xs text-ink-soft">
                      {amount ?? "Whitelist spot"} · {c.projectName}
                    </p>
                    <p className="mt-1 text-sm font-bold text-rose-700">
                      Expired{deadline ? ` · claim window closed ${formatClaimDate(deadline)}` : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>Your raffles</CardTitle>
        </CardHeader>
        <CardContent>
          {!loaded ? (
            <p className="text-sm text-ink-soft">Loading…</p>
          ) : joined.length === 0 ? (
            <p className="text-sm text-ink-soft">
              You have not joined any raffle yet.{" "}
              <Link href="/explore" className="font-bold text-orange-700 hover:underline">
                Browse quests →
              </Link>
            </p>
          ) : (
            <ul className="space-y-3">
              {joined.map((c) => {
                const deadline = claimDeadlineIso(c.drawnAt);
                const left = daysLeftUntil(deadline);
                const expiredWin = c.winnersAnnounced && c.isWinner && left !== null && left < 0;
                return (
                  <li
                    key={c.campaignId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-ink bg-cream p-3"
                  >
                    <div>
                      <p className="font-bold">{c.title}</p>
                      <p className="text-xs text-ink-soft">
                        {c.rewardToken === "WHITELIST"
                          ? `Whitelist · ${winnersText({
                              winnerCount: c.winnerCount,
                              rewardToken: "WHITELIST",
                            })}`
                          : `${c.rewardPoolGnot} ${c.rewardToken} · ${winnersText({
                              winnerCount: c.winnerCount,
                              rewardToken: c.rewardToken as "GNOT" | "USDC" | "USDT" | "WHITELIST",
                            })}`}
                        {" · ends "}
                        {c.endDate}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!c.winnersAnnounced ? (
                        <span className="text-xs font-bold text-orange-700">Waiting</span>
                      ) : c.isWinner ? (
                        expiredWin ? (
                          <span className="text-xs font-bold text-rose-700">Expired</span>
                        ) : claimedIds.has(c.campaignId) ? (
                          <span className="text-xs font-bold text-emerald-700">Claimed</span>
                        ) : (
                          <span className="text-xs font-bold text-emerald-700">You won</span>
                        )
                      ) : (
                        <span className="text-xs font-bold text-ink-soft">Not this time</span>
                      )}
                      <Link
                        href={`/campaigns/${c.campaignId}`}
                        className="text-sm font-bold text-orange-700 hover:underline"
                      >
                        Open →
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {joined.length > 0 && (
            <p className="mt-3 text-xs leading-relaxed text-ink-soft">
              The draw happens when a campaign ends. Winners have 14 days from the draw date to claim.
            </p>
          )}
          {noDb && (
            <p className="mt-3 text-xs text-ink-soft">
              Raffles shown here are the ones saved on this device.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>Claim history</CardTitle>
        </CardHeader>
        <CardContent>
          {!loaded ? (
            <p className="text-sm text-ink-soft">Loading…</p>
          ) : claims.length === 0 ? (
            <p className="text-sm text-ink-soft">
              No claims yet. Rewards you claim move here and leave the list above.
            </p>
          ) : (
            <ul className="space-y-3">
              {claims.map((cl) => (
                <li
                  key={cl.id}
                  className="rounded-lg border-2 border-ink bg-cream p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold">{cl.campaignTitle}</p>
                      <p className="text-xs text-ink-soft">
                        {cl.rewardToken === "WHITELIST"
                          ? "Whitelist spot"
                          : `${cl.rewardAmountGnot} ${cl.rewardToken}`}{" "}
                        · claimed {new Date(cl.createdAt).toLocaleDateString("en-GB", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </p>
                      {cl.transactionHash && (
                        <p className="mt-1 break-all text-xs text-ink-soft">
                          Paid in {cl.transactionHash}
                        </p>
                      )}
                    </div>
                    <span className="text-xs font-bold text-emerald-700">{claimStatusText(cl)}</span>
                  </div>
                  {cl.status === "PENDING" && cl.payoutEvmAddress && (
                    <div className="mt-3 space-y-2 border-t-2 border-dashed border-ink/20 pt-3">
                      <p className="text-sm leading-relaxed">
                        The platform sends {cl.rewardAmountGnot} {cl.payoutToken} to{" "}
                        <span className="break-all font-mono text-xs">{cl.payoutEvmAddress}</span> on{" "}
                        {networkLabel(cl.payoutChainId)}. This shows as paid once the transfer lands
                        on-chain.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={verifyTx[cl.id] ?? ""}
                          onChange={(e) =>
                            setVerifyTx((prev) => ({ ...prev, [cl.id]: e.target.value }))
                          }
                          placeholder="Paste the payout transaction hash"
                          className="min-w-64 flex-1 rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm"
                        />
                        <button
                          type="button"
                          disabled={verifying === cl.id}
                          onClick={() => void verifyPayout(cl)}
                          className="rounded-lg border-2 border-ink bg-orange-500 px-4 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400 disabled:opacity-50"
                        >
                          {verifying === cl.id ? "Checking…" : "Check payment"}
                        </button>
                      </div>
                      {verifyError && verifying === null && (
                        <p className="text-sm font-bold text-rose-600">{verifyError}</p>
                      )}
                    </div>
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
