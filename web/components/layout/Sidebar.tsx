"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Coins,
  Compass,
  Gift,
  LayoutDashboard,
  PlusSquare,
  Settings,
  Trophy,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/explore", label: "Quests", icon: Compass },
  { href: "/dashboard", label: "Profile", icon: LayoutDashboard },
  { href: "/rewards", label: "Reward Center", icon: Gift },
  { href: "/stake", label: "Stake", icon: Coins },
  { href: "/creator", label: "Creator", icon: PlusSquare },
  { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { href: "/settings", label: "Settings", icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="fixed inset-y-0 left-0 z-20 flex w-60 flex-col border-r-2 border-ink bg-white">
      <Link href="/" className="flex items-center gap-2 border-b-2 border-ink px-5 py-4">
        <span className="flex size-9 items-center justify-center rounded-lg border-2 border-ink bg-orange-500 text-ink shadow-[3px_3px_0_#111111]">
          <Zap className="size-5" strokeWidth={2.5} />
        </span>
        <span className="font-display text-2xl uppercase leading-none tracking-wide text-ink">
          Proof<span className="text-orange-600">ly</span>
        </span>
      </Link>

      <nav className="flex flex-col gap-1 p-3">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || (href !== "/explore" && pathname.startsWith(href));
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "flex items-center gap-3 rounded-lg border-2 px-3 py-2.5 text-sm font-bold transition-all",
                active
                  ? "border-ink bg-orange-500 text-ink shadow-[3px_3px_0_#111111]"
                  : "border-transparent text-ink hover:border-ink hover:bg-cream"
              )}
            >
              <Icon className="size-4" strokeWidth={2.5} />
              {label}
            </Link>
          );
        })}
      </nav>

    </aside>
  );
}
