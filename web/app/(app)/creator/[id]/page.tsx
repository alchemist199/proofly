// Edit a draft campaign (Phase 2). Server page only resolves the route
// param and hands it to the client loader, which fetches the campaign
// through the API. (use(params) in a client component blocks prerendering
// under Next 16 cache components, so the param is awaited here instead.)
// This is a creator-only edit screen, not a navigation that must render
// instantly, so Instant Navigation validation is off for this segment.
export const instant = false;

import EditCampaignClient from "@/components/creator/EditCampaignClient";

export default async function EditCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditCampaignClient id={id} />;
}
