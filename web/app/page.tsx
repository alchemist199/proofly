import Link from "next/link";
import { Suspense, cache } from "react";
import { connection } from "next/server";
import { ArrowRight, Zap } from "lucide-react";
import { getPublicCampaigns } from "@/lib/campaigns";
import CampaignCard from "@/components/campaign/CampaignCard";
import SpeedStrip from "@/components/fx/SpeedStrip";
import ConnectWallet from "@/components/wallet/ConnectWallet";
import NotificationBell from "@/components/layout/NotificationBell";
import { Button } from "@/components/ui/button";

const STEPS = [
  {
    n: "01",
    title: "Discover",
    text: "Find a campaign you like. Pool, winners, and quests are all out in the open.",
  },
  {
    n: "02",
    title: "Complete",
    text: "Do the quests. Social, on-chain, quiz, or build something. Each one says how it gets checked.",
  },
  {
    n: "03",
    title: "Prove",
    text: "Submit your proof. It gets checked, by code or by a human. Unverified means nothing.",
  },
  {
    n: "04",
    title: "Earn",
    text: "Get verified and you are in the raffle.",
  },
];

// One fetch per request shared by both data spots below (React cache).
const getLandingCampaigns = cache(getPublicCampaigns);

async function LiveCampaigns() {
  await connection();
  const campaigns = await getLandingCampaigns();
  return (
    <section className="mx-auto max-w-6xl px-6 py-14">
      <div className="flex items-end justify-between gap-4">
        <h2 className="font-display text-4xl uppercase tracking-wide">Live campaigns</h2>
        <Link href="/explore" className="text-sm font-bold text-orange-700 hover:underline">
          View all →
        </Link>
      </div>
      <div className="mt-8 grid gap-5 md:grid-cols-3">
        {campaigns.map((c) => (
          <CampaignCard key={c.id} campaign={c} />
        ))}
      </div>
    </section>
  );
}

export default function Landing() {
  return (
    <div className="min-h-screen">
      {/* Top bar */}
      <header className="sticky top-0 z-20 border-b-2 border-ink bg-cream/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-lg border-2 border-ink bg-orange-500 text-ink shadow-[3px_3px_0_#111111]">
              <Zap className="size-5" strokeWidth={2.5} />
            </span>
            <span className="font-display text-2xl uppercase leading-none tracking-wide">
              Proof<span className="text-orange-600">ly</span>
            </span>
          </Link>
          <nav className="flex items-center gap-5">
            <Link href="/explore" className="hidden text-sm font-bold hover:underline md:inline-block">
              Quests
            </Link>
            <Link href="/leaderboard" className="hidden text-sm font-bold hover:underline md:inline-block">
              Leaderboard
            </Link>
            <NotificationBell />
            <ConnectWallet />
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden border-b-2 border-ink">
        <div className="halftone pointer-events-none absolute inset-0" aria-hidden="true" />
        <span
          aria-hidden="true"
          className="text-outline pointer-events-none absolute -right-6 top-2 hidden select-none font-display text-[11rem] uppercase leading-none opacity-55 lg:block"
        >
          Prove
        </span>
        <div className="relative mx-auto max-w-6xl px-6 pb-16 pt-16">
          <h1 className="mt-6 font-display text-6xl uppercase leading-[0.95] tracking-wide md:text-7xl">
            Discover.
            <br />
            Complete. <span className="bg-orange-500 px-2 text-ink shadow-[6px_6px_0_#111111]">Prove.</span>
            <br />
            Earn.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-soft">
            Pick a campaign, do the quests, show your proof.
            Win and the fixed prize is yours. Nothing counts until it&apos;s verified.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link href="/explore">
              <Button size="lg">
                Browse quests <ArrowRight />
              </Button>
            </Link>
            <Link href="/dashboard">
              <Button variant="outline" size="lg">
                Profile
              </Button>
            </Link>
          </div>
          <div className="mt-10">
            <SpeedStrip />
          </div>
        </div>
        <div className="slash mx-6 mb-0" aria-hidden="true" />
      </section>

      {/* How it works */}
      <section className="mx-auto max-w-6xl px-6 py-14">
        <h2 className="font-display text-4xl uppercase tracking-wide">How it works</h2>
        <div className="mt-8 grid gap-5 md:grid-cols-4">
          {STEPS.map((s) => (
            <div key={s.n} className="rounded-xl border-2 border-ink bg-white p-5 shadow-[6px_6px_0_#111111]">
              <p className="font-display text-3xl text-orange-600">{s.n}</p>
              <p className="mt-2 font-display text-xl uppercase tracking-wide">{s.title}</p>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Featured campaigns */}
      <Suspense
        fallback={
          <section className="mx-auto max-w-6xl px-6 py-14">
            <p className="font-display text-2xl uppercase">Loading campaigns…</p>
          </section>
        }
      >
        <LiveCampaigns />
      </Suspense>

      <footer className="border-t-2 border-ink bg-ink py-8 text-cream">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-6 text-sm md:flex-row md:items-center md:justify-between">
          <p className="font-display text-xl uppercase tracking-wide">
            Proof<span className="text-orange-500">ly</span>
          </p>
          <p className="text-cream/70">Proofly · Gno.land · Onyx testnet</p>
        </div>
      </footer>
    </div>
  );
}
