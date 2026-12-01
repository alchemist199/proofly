"use client";

import Link from "next/link";
import ConnectWallet from "@/components/wallet/ConnectWallet";
import NotificationBell from "@/components/layout/NotificationBell";

export default function TopNav({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b-2 border-ink bg-cream/90 px-6 py-3 backdrop-blur">
      <div>
        <h1 className="font-display text-2xl uppercase leading-none tracking-wide text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-xs font-medium text-ink-soft">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-3">
        <span className="hidden text-xs font-bold text-ink xl:inline-block">
          GNOT · Onyx testnet
        </span>
        <Link href="/explore" className="hidden text-sm font-bold text-orange-700 hover:underline md:inline-block">
          Quests
        </Link>
        <NotificationBell />
        <ConnectWallet />
      </div>
    </header>
  );
}
