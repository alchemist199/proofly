// Hunter overview (Phase 3).
// GET /api/hunter/[wallet] -> joined campaigns with per-quest status,
// full submission history, and XP. XP is always 0 here: XP comes only
// from verified completions, and verification lands in Phase 4.
// DB ids for seed rows are `seed-<slug>`; this route strips the prefix
// so the dashboard can link to the public campaign pages.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getHunterOverview } from "@/lib/hunter";
import { isGnoAddress } from "@/lib/validation";

function noDb() {
  return NextResponse.json(
    { error: "Not available on this preview." },
    { status: 503 }
  );
}

function publicId(dbId: string): string {
  return dbId.startsWith("seed-") ? dbId.slice("seed-".length) : dbId;
}

export async function GET(_req: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  const db = getDb();
  if (!db) return noDb();
  if (!isGnoAddress(wallet)) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  try {
    const overview = await getHunterOverview(db, wallet);
    return NextResponse.json({
      ...overview,
      joined: overview.joined.map((c) => ({
        ...c,
        campaignId: publicId(c.campaignId),
        quests: c.quests.map((q) => ({ ...q, questId: publicId(q.questId) })),
      })),
      submissions: overview.submissions.map((s) => ({
        ...s,
        campaignId: publicId(s.campaignId),
        questId: publicId(s.questId),
      })),
      claims: overview.claims.map((c) => ({
        ...c,
        campaignId: publicId(c.campaignId),
      })),
    });
  } catch (e) {
    return NextResponse.json({ error: "Failed to read hunter data.", details: [String(e)] }, { status: 500 });
  }
}
