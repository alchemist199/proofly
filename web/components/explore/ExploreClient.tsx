"use client";

// Explore filters (Phase 1 UI, Phase 2 data). The server page fetches the
// campaigns (Postgres when reachable, seed fallback) and hands them here;
// this component only filters what it was given. Category list is derived
// from the campaigns actually present, so creator-made categories appear
// as soon as a campaign using them exists.

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { PublicCampaign } from "@/lib/campaigns";
import CampaignCard from "@/components/campaign/CampaignCard";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function ExploreClient({ campaigns }: { campaigns: PublicCampaign[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("All");

  const categories = useMemo(() => {
    const seen = new Set<string>();
    for (const c of campaigns) seen.add(c.category);
    return ["All", ...[...seen].sort()];
  }, [campaigns]);

  const liveCount = campaigns.filter((c) => c.source === "db").length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (category !== "All" && c.category !== category) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.projectName.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [query, category, campaigns]);

  return (
    <div>
      <div className="mt-6 flex flex-col gap-4 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-soft" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search campaigns, projects…"
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {categories.map((cat) => (
            <Button
              key={cat}
              size="sm"
              variant={category === cat ? "default" : "outline"}
              onClick={() => setCategory(cat)}
              className={cn(category === cat && "shadow-[3px_3px_0_#111111]")}
            >
              {cat}
            </Button>
          ))}
        </div>
      </div>

      <p className="mt-5 text-sm font-bold">
        {filtered.length} campaign{filtered.length === 1 ? "" : "s"}
        {category !== "All" ? ` in ${category}` : ""}
        {query.trim() ? ` matching “${query.trim()}”` : ""}
        {liveCount > 0 && (
          <span className="font-medium text-ink-soft">
            {" "}· {liveCount} made by creators
            {campaigns.length - liveCount > 0 &&
              `, ${campaigns.length - liveCount} examples to try`}
          </span>
        )}
      </p>

      {filtered.length === 0 ? (
        <div className="mt-6 rounded-xl border-2 border-dashed border-ink bg-white p-10 text-center shadow-[6px_6px_0_#111111]">
          <p className="font-display text-2xl uppercase">No campaigns found</p>
          <p className="mt-2 text-sm text-ink-soft">Try a different search or category.</p>
        </div>
      ) : (
        <div className="mt-5 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((c) => (
            <CampaignCard key={c.id} campaign={c} />
          ))}
        </div>
      )}
    </div>
  );
}
