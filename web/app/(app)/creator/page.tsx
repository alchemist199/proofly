import Link from "next/link";
import MyCampaigns from "@/components/creator/MyCampaigns";
import ReviewQueue from "@/components/creator/ReviewQueue";
import TopNav from "@/components/layout/TopNav";
import { Button } from "@/components/ui/button";

export default function CreatorDashboard() {
  return (
    <div>
      <TopNav title="Creator" subtitle="Your projects, campaigns, and submissions" />
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button asChild>
          <Link href="/creator/new">Create quest</Link>
        </Button>
        <p className="text-sm text-ink-soft">
          Build a campaign, add quests, preview it live, then publish it.
        </p>
      </div>

      <MyCampaigns />

      <ReviewQueue />
    </div>
  );
}
