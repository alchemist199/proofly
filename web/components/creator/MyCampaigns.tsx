"use client";

// "My campaigns" for the Creator dashboard (Phase 2). Lists the campaigns
// owned by the connected wallet, with Edit (drafts only) and Publish
// (draft -> live) actions. No wallet connected -> an honest
// connect prompt instead of someone else's campaigns.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/components/wallet/WalletProvider";
import { doRealmCall } from "@/lib/adena";
import { connectEvmWallet, isEvmInstalled } from "@/lib/evm";
import { DEFAULT_EVM_NETWORK_ID } from "@/lib/evm-networks";
import { payForPublish, type PublishCampaignSummary, type PublishProof } from "@/lib/publish-payment";
import { buildDrawCall } from "@/lib/realm";
import { formatAmount, shortAddr } from "@/lib/seed";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface MyCampaign {
  id: string;
  title: string;
  category: string;
  rewardPoolGnot: string | number;
  rewardToken: string;
  winnerCount: number;
  winnersAnnounced: boolean;
  raffleFeeGnot: string | number;
  gasBudgetGnot: string | number;
  platformFeeMethod: string | null;
  platformFeeUsd: string | number | null;
  platformFeeGnot: string | number | null;
  status: string;
  startDate: string;
  endDate: string;
  project: { name: string };
  quests: { id: string }[];
}

export default function MyCampaigns() {
  const { address, installed, connect, connecting } = useWallet();
  const [campaigns, setCampaigns] = useState<MyCampaign[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<string | null>(null);
  const [evmAddress, setEvmAddress] = useState<string | null>(null);

  const load = useCallback(async (wallet: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns?creator=${encodeURIComponent(wallet)}`);
      const data = await res.json();
      // 503 means the database is not connected on this deployment
      // (no DATABASE_URL, or it cannot be reached). There are no
      // stored campaigns to list then, so show the normal empty state
      // instead of a red error banner for what is not a real failure.
      if (res.status === 503) {
        setCampaigns([]);
        return;
      }
      if (!res.ok) throw new Error(data.error ?? "Failed to load campaigns.");
      setCampaigns(data.campaigns ?? []);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (address) void load(address);
    else setCampaigns([]);
  }, [address, load]);

  // Publish pays first, then goes live. The deposit + fee move in the
  // creator's wallet (Adena for GNOT, the EVM wallet for USDC/USDT),
  // and the server checks the payment on-chain before flipping the
  // campaign to live. A failed payment never publishes.
  async function publish(c: MyCampaign) {
    if (!address) return;
    setPublishing(c.id);
    setError(null);
    try {
      const summary: PublishCampaignSummary = {
        id: c.id,
        rewardToken: (c.rewardToken as PublishCampaignSummary["rewardToken"]) ?? "GNOT",
        rewardPoolGnot: Number(c.rewardPoolGnot) || 0,
        platformFeeMethod: (c.platformFeeMethod as "GNOT" | "STABLE" | null) ?? null,
        platformFeeUsd: c.platformFeeUsd === null || c.platformFeeUsd === undefined ? null : Number(c.platformFeeUsd),
        platformFeeGnot: c.platformFeeGnot === null || c.platformFeeGnot === undefined ? null : Number(c.platformFeeGnot),
        gasBudgetGnot: Number(c.gasBudgetGnot) || 0,
        winnerCount: Number(c.winnerCount) || 50,
        endDate: c.endDate,
      };
      const needsEvm =
        summary.platformFeeMethod === "STABLE" ||
        summary.rewardToken === "USDC" ||
        summary.rewardToken === "USDT";
      let evm = evmAddress;
      if (needsEvm && !evm) {
        if (!isEvmInstalled()) {
          throw new Error("No EVM wallet found in this browser. Install MetaMask first, then publish.");
        }
        evm = await connectEvmWallet();
        setEvmAddress(evm);
      }
      // The Deposit may already be on-chain even when paying throws
      // (lost hash, duplicate Deposit refused by the realm). Do not
      // strand the campaign: send an empty proof and let the server
      // check the realm and recover it. When nothing was paid, the
      // server answers "pay first", so a real failure still shows.
      let proof: PublishProof;
      try {
        proof = await payForPublish(summary, {
          gnotAddress: address,
          evmAddress: evm,
          evmNetworkId: DEFAULT_EVM_NETWORK_ID,
        });
      } catch {
        proof = {};
      }
      const res = await fetch(`/api/campaigns/${c.id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(proof),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Publishing failed.");
      await load(address);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPublishing(null);
    }
  }

  // Run the draw on-chain, then record the winners. The draw happens
  // in Adena; the server reads the winners back from the chain before
  // anything is recorded here.
  async function draw(c: MyCampaign) {
    if (!address) return;
    setDrawing(c.id);
    setError(null);
    try {
      const result = await doRealmCall(buildDrawCall(address, c.id));
      if (!result.txHash) throw new Error("Adena ran the draw but did not return its hash.");
      const res = await fetch(`/api/campaigns/${c.id}/draw`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletAddress: address, txHash: result.txHash }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "The draw did not go through.");
      await load(address);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrawing(null);
    }
  }

  if (!address) {
    return (
      <Card className="mt-5">
        <CardHeader>
          <CardTitle>My quests</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-ink-soft">
            Connect your Adena wallet to see the quests you created. Quests belong to the wallet
            that created them.
          </p>
          {installed ? (
            <Button size="sm" onClick={connect} disabled={connecting}>
              {connecting ? "Connecting…" : "Connect Adena"}
            </Button>
          ) : (
            <Button size="sm" asChild>
              <a href="https://adena.app/" target="_blank" rel="noreferrer">
                Install Adena
              </a>
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mt-5">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>
            My quests · <span className="font-mono text-sm">{shortAddr(address)}</span>
          </CardTitle>
          <Button size="sm" asChild>
            <Link href="/creator/new">Create quest</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {error && (
          <p className="mb-3 rounded-lg border-2 border-ink bg-rose-400 p-3 text-sm font-bold">{error}</p>
        )}
        {loading ? (
          <p className="text-sm text-ink-soft">Loading your quests…</p>
        ) : campaigns.length === 0 ? (
          <p className="text-sm text-ink-soft">
            No quests yet. Build your first one: project, quests, raffle fee, then publish it live.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b-2 border-ink">
                  <th className="pb-2 pr-4 font-display uppercase tracking-wide">Quest</th>
                  <th className="pb-2 pr-4 font-display uppercase tracking-wide">Status</th>
                  <th className="pb-2 pr-4 font-display uppercase tracking-wide">Pool</th>
                  <th className="pb-2 pr-4 font-display uppercase tracking-wide">Winners</th>
                  <th className="pb-2 pr-4 font-display uppercase tracking-wide">Fee</th>
                  <th className="pb-2 pr-4 font-display uppercase tracking-wide">Quests</th>
                  <th className="pb-2 font-display uppercase tracking-wide">Actions</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.id} className="border-b border-ink/10">
                    <td className="py-3 pr-4">
                      <Link href={`/campaigns/${c.id}`} className="font-bold text-orange-700 hover:underline">
                        {c.title}
                      </Link>
                      <p className="text-xs text-ink-soft">
                        {c.project.name} · {c.category} · {String(c.startDate).slice(0, 10)} →{" "}
                        {String(c.endDate).slice(0, 10)}
                      </p>
                    </td>
                    <td className="py-3 pr-4">
                      <span className="font-bold">{c.status.replace("_", " ")}</span>
                    </td>
                    <td className="py-3 pr-4 font-bold">
                      {c.rewardToken === "WHITELIST" ? "Whitelist" : `${Number(c.rewardPoolGnot)} ${c.rewardToken}`}
                    </td>
                    <td className="py-3 pr-4 font-bold">
                      {c.rewardToken === "WHITELIST"
                        ? `${c.winnerCount} spots`
                        : `${c.winnerCount} · ${formatAmount(Number(c.rewardPoolGnot) / (c.winnerCount || 50))} ${c.rewardToken} each`}
                    </td>
                    <td className="py-3 pr-4 font-bold">{Number(c.raffleFeeGnot)} GNOT</td>
                    <td className="py-3 pr-4">{c.quests.length}</td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-2">
                        {c.status === "DRAFT" && (
                          <>
                            <Button size="sm" variant="outline" asChild>
                              <Link href={`/creator/${c.id}`}>Edit</Link>
                            </Button>
                            <Button size="sm" onClick={() => void publish(c)} disabled={publishing === c.id}>
                              {publishing === c.id ? "Publishing…" : "Publish"}
                            </Button>
                          </>
                        )}
                        {c.status === "PENDING_REVIEW" && (
                          <Button size="sm" onClick={() => void publish(c)} disabled={publishing === c.id}>
                            {publishing === c.id ? "Publishing…" : "Publish"}
                          </Button>
                        )}
                        {c.status === "ACTIVE" && !c.winnersAnnounced && new Date(c.endDate).getTime() <= Date.now() && (
                          <Button size="sm" onClick={() => void draw(c)} disabled={drawing === c.id}>
                            {drawing === c.id ? "Drawing…" : "Run draw"}
                          </Button>
                        )}
                        {c.status === "ACTIVE" && (c.winnersAnnounced || new Date(c.endDate).getTime() > Date.now()) && (
                          <span className="text-xs font-bold text-emerald-700">Live on Quests</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
