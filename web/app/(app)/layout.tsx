import { Suspense } from "react";
import Link from "next/link";
import Sidebar from "@/components/layout/Sidebar";

// Sidebar uses usePathname() to highlight the active nav item. During static
// prerendering that hook needs a Suspense boundary, otherwise the build
// fails with CLIENT_HOOK_DYNAMIC. The fallback is the same nav without the
// active highlight.
function SidebarFallback() {
  return (
    <aside className="fixed inset-y-0 left-0 z-20 flex w-60 flex-col border-r-2 border-ink bg-white">
      <div className="flex items-center gap-2 border-b-2 border-ink px-4 py-4">
        <Link href="/" className="font-display text-2xl tracking-wide text-orange-600">
          PROOFLY
        </Link>
      </div>
      <nav className="flex flex-col gap-1 p-3 text-sm font-bold">
        <Link href="/explore" className="rounded-md px-3 py-2 hover:bg-cream">
          Quests
        </Link>
        <Link href="/dashboard" className="rounded-md px-3 py-2 hover:bg-cream">
          Profile
        </Link>
        <Link href="/rewards" className="rounded-md px-3 py-2 hover:bg-cream">
          Reward Center
        </Link>
        <Link href="/stake" className="rounded-md px-3 py-2 hover:bg-cream">
          Stake
        </Link>
        <Link href="/creator" className="rounded-md px-3 py-2 hover:bg-cream">
          Creator
        </Link>
        <Link href="/leaderboard" className="rounded-md px-3 py-2 hover:bg-cream">
          Leaderboard
        </Link>
        <Link href="/settings" className="rounded-md px-3 py-2 hover:bg-cream">
          Settings
        </Link>
      </nav>
      <div className="mt-auto border-t-2 border-ink p-4 text-xs text-ink-soft">
        Proof-based quests. GNOT raffles. XP, not promises.
      </div>
    </aside>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <Suspense fallback={<SidebarFallback />}>
        <Sidebar />
      </Suspense>
      <div className="pl-60">
        <main className="mx-auto w-full max-w-6xl px-6 py-6">{children}</main>
      </div>
    </div>
  );
}
