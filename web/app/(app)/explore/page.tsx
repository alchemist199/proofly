// Explore (Phase 2): server page reads the public campaign list
// (Postgres when reachable, seed fallback — lib/campaigns.ts never
// throws) at request time, then hands it to the client filter UI.
// connection() defers the read past prerendering, per the Next 16
// cache-components docs; the Suspense boundary keeps the static shell
// (sidebar + title) while the list streams in.

import { Suspense } from "react";
import { connection } from "next/server";
import { getPublicCampaigns } from "@/lib/campaigns";
import ExploreClient from "@/components/explore/ExploreClient";
import TopNav from "@/components/layout/TopNav";

async function ExploreData() {
  await connection();
  const campaigns = await getPublicCampaigns();
  return <ExploreClient campaigns={campaigns} />;
}

export default function ExplorePage() {
  return (
    <div>
      <TopNav title="Quests" />
      <Suspense
        fallback={
          <div className="mt-6 rounded-xl border-2 border-dashed border-ink bg-white p-10 text-center shadow-[6px_6px_0_#111111]">
            <p className="font-display text-2xl uppercase">Loading campaigns…</p>
          </div>
        }
      >
        <ExploreData />
      </Suspense>
    </div>
  );
}
