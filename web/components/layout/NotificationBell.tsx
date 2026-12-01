"use client";

// Notification bell (header, every page). Notifications live on this
// device (localStorage, per GNOT wallet). A notification is only added
// when the matching event really happened in this browser: joining a
// campaign, submitting evidence, or a real win read from the database.
// Nothing is faked, and no "ending soon" notes are invented.
// Opening the panel marks everything read.

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import {
  NOTIFY_EVENT,
  addNotification,
  loadNotifications,
  markAllRead,
  seedWelcome,
  type ProoflyNotification,
} from "@/lib/notifications";
import { perWinnerText } from "@/lib/seed";

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms) || ms < 0) return "just now";
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

export default function NotificationBell() {
  const { address } = useWallet();
  const [list, setList] = useState<ProoflyNotification[]>([]);
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const winsCheckedFor = useRef<string | null>(null);

  const refresh = useCallback(() => {
    setList(loadNotifications(address));
  }, [address]);

  // Seed the welcome note once, and refresh on every local add.
  useEffect(() => {
    seedWelcome(address);
    refresh();
    window.addEventListener(NOTIFY_EVENT, refresh);
    return () => window.removeEventListener(NOTIFY_EVENT, refresh);
  }, [address, refresh]);

  // Win check: when a wallet connects, ask the hunter overview once.
  // A win notification is added ONLY when the database says this
  // wallet really won a campaign whose draw has happened. No wins
  // exist today, so nothing is added until a real draw does.
  useEffect(() => {
    if (!address || winsCheckedFor.current === address) return;
    winsCheckedFor.current = address;
    void (async () => {
      try {
        const res = await fetch(`/api/hunter/${encodeURIComponent(address)}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          joined?: {
            campaignId: string;
            title: string;
            rewardPoolGnot: number;
            rewardToken: string;
            winnerCount: number;
            winnersAnnounced: boolean;
            isWinner: boolean;
          }[];
        };
        for (const c of data.joined ?? []) {
          if (!c.isWinner || !c.winnersAnnounced) continue;
          const each = perWinnerText({
            rewardPoolGnot: c.rewardPoolGnot,
            rewardToken: c.rewardToken as "GNOT" | "USDC" | "USDT" | "WHITELIST",
            winnerCount: c.winnerCount,
          });
          addNotification(address, {
            kind: "win",
            ref: `win:${c.campaignId}`,
            title: `You won ${c.title}`,
            body:
              each != null
                ? `You won ${each}. Claim it from the Reward Center.`
                : "You won a whitelist spot. Claim it from the Reward Center.",
          });
        }
        refresh();
      } catch {
        // Offline: the bell just shows what is saved on this device.
      }
    })();
  }, [address, refresh]);

  // Close the panel when clicking outside it.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open ]);

  const unread = list.filter((n) => !n.read).length;

  function toggle() {
    if (!open) {
      // Opening the panel marks everything read.
      markAllRead(address);
      setList(loadNotifications(address));
    }
    setOpen((o) => !o);
  }

  return (
    <div className="relative flex items-center gap-1.5" ref={panelRef}>
      <button
        type="button"
        onClick={toggle}
        aria-label={unread > 0 ? `${unread} unread notifications` : "Notifications"}
        title="Notifications"
        className="relative flex size-9 items-center justify-center rounded-lg border-2 border-ink bg-white shadow-[2px_2px_0_#111111] transition-transform hover:-translate-y-0.5"
      >
        <Bell className="size-4" />
      </button>
      {unread > 0 && (
        <span className="text-xs font-bold text-orange-700">
          {unread} new
        </span>
      )}
      {open && (
        <div className="absolute right-0 top-11 w-80 overflow-hidden rounded-xl border-2 border-ink bg-white shadow-[6px_6px_0_#111111]">
          <div className="flex items-center justify-between border-b-2 border-ink bg-cream px-4 py-2.5">
            <p className="font-display text-lg uppercase tracking-wide">Notifications</p>
            <button
              type="button"
              onClick={() => {
                markAllRead(address);
                setList(loadNotifications(address));
              }}
              className="inline-flex items-center gap-1 text-xs font-bold text-orange-700 hover:underline"
            >
              <CheckCheck className="size-3.5" /> Mark all read
            </button>
          </div>
          {list.length === 0 ? (
            <p className="p-4 text-sm leading-relaxed text-ink-soft">
              Nothing yet. Joins, evidence, and wins show up here.
            </p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {list.map((n) => (
                <li
                  key={n.id}
                  className={`border-b border-ink/10 px-4 py-3 last:border-b-0 ${n.read ? "" : "bg-orange-50"}`}
                >
                  <p className="text-sm font-bold">{n.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{n.body}</p>
                  <p className="mt-1 text-[11px] font-medium text-ink-soft">{timeAgo(n.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
