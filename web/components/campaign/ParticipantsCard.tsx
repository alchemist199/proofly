// Participants card on the campaign detail page (replaces the old
// Eligibility card). The list is real: wallets that paid the raffle fee
// and joined on-chain (Participation rows). No photo is stored in the
// database, so each proofer gets an initial avatar. A wallet address
// never shows in full: only its first 8 characters.

import { getCampaignParticipants } from "@/lib/campaigns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

// Auto-created users get a placeholder username like hunter-xqkskhu4
// (lib/hunter.ts): the 8 chars are a slice of the bech32 wallet
// address, not a name, so it never shows as one.
const PLACEHOLDER_USERNAME = /^(hunter|creator)-[a-z0-9]{8}$/;

// Front of the address only, never the full address.
function frontAddr(addr: string): string {
  if (addr.length <= 10) return addr;
  return `${addr.slice(0, 8)}…`;
}

const AVATAR_COLORS: { bg: string; fg: string }[] = [
  { bg: "#f97316", fg: "#ffffff" },
  { bg: "#111111", fg: "#ffffff" },
  { bg: "#b45309", fg: "#ffffff" },
  { bg: "#e2d69b", fg: "#111111" },
];

function avatarColor(addr: string): { bg: string; fg: string } {
  let sum = 0;
  for (let i = 0; i < addr.length; i++) sum += addr.charCodeAt(i);
  return AVATAR_COLORS[sum % AVATAR_COLORS.length];
}

export default async function ParticipantsCard({
  campaignId,
  total,
}: {
  campaignId: string;
  total: number;
}) {
  const list = await getCampaignParticipants(campaignId);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Participants ({total})
        </CardTitle>
      </CardHeader>
      <CardContent>
        {list.length === 0 ? (
          <p className="text-sm text-ink-soft">
            No one in yet. Finish the quests and join the draw.
          </p>
        ) : (
          <ul className="max-h-96 space-y-1 overflow-y-auto pr-1">
            {list.map((p) => {
              const isPlaceholder = PLACEHOLDER_USERNAME.test(p.username);
              const name = isPlaceholder ? frontAddr(p.walletAddress) : p.username;
              const color = avatarColor(p.walletAddress);
              return (
                <li key={p.walletAddress} className="flex items-center gap-3 border-b-2 border-dashed border-ink/10 py-2 last:border-b-0">
                  <span
                    aria-hidden
                    className="flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold"
                    style={{ backgroundColor: color.bg, color: color.fg }}
                  >
                    {name.charAt(0).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold">{name}</span>
                    {!isPlaceholder && (
                      <span className="block font-mono text-xs text-ink-soft">
                        {frontAddr(p.walletAddress)}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {total > list.length && (
          <p className="mt-3 text-xs text-ink-soft">
            and {total - list.length} more joined
          </p>
        )}
      </CardContent>
    </Card>
  );
}
