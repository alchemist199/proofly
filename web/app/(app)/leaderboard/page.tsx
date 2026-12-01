import Link from "next/link";
import { Trophy } from "lucide-react";
import TopNav from "@/components/layout/TopNav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function LeaderboardPage() {
  // No proofer XP exists yet, so the board is an honest empty state instead
  // of invented rows. XP comes from verified quests only.
  return (
    <div>
      <TopNav title="Leaderboard" subtitle="Top proofers" />
      <div className="mt-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Trophy className="size-5 text-orange-600" /> Top proofers by XP
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-relaxed text-ink-soft">
              No proofers on the board yet. You earn XP from verified quests, and no quests have been
              verified yet.
            </p>
            <Link href="/explore" className="mt-3 inline-block text-sm font-bold text-orange-700 hover:underline">
              Browse quests and be the first →
            </Link>
          </CardContent>
        </Card>
      </div>
      <p className="mt-5 text-xs text-ink-soft">
        XP is an internal reputation score. It is not a token and cannot be withdrawn or exchanged.
      </p>
    </div>
  );
}
