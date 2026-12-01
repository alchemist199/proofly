// Notifications, saved on this device (localStorage).
// Nothing here is faked: a notification is only added when the matching
// event really happened in this browser (join, evidence submitted, a
// real win read from the database). "Campaign ending soon" is NOT
// added, because no scheduler runs in the browser to know that.
// Timestamps are the real event time, never made up.

export type NotificationKind = "welcome" | "join" | "evidence" | "win";

export interface ProoflyNotification {
  id: string;
  kind: NotificationKind;
  // Stable key used to avoid adding the same event twice, e.g.
  // "win:<campaignId>". Empty for one-off notes.
  ref: string;
  title: string;
  body: string;
  createdAt: string; // ISO timestamp of the real event
  read: boolean;
}

export const NOTIFY_EVENT = "questflow:notify";

function keyFor(address: string | null): string {
  return `questflow-notifications:${address ?? "guest"}`;
}

function seededKeyFor(address: string | null): string {
  return `questflow-notifications-seeded:${address ?? "guest"}`;
}

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function loadNotifications(address: string | null): ProoflyNotification[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(keyFor(address));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProoflyNotification[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveNotifications(address: string | null, list: ProoflyNotification[]): void {
  try {
    localStorage.setItem(keyFor(address), JSON.stringify(list));
  } catch {
    // Storage full or blocked: notifications just don't persist.
  }
  window.dispatchEvent(new CustomEvent(NOTIFY_EVENT));
}

/** One welcome note, only the first time this wallet opens the bell. */
export function seedWelcome(address: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (localStorage.getItem(seededKeyFor(address))) return;
    localStorage.setItem(seededKeyFor(address), "1");
  } catch {
    return;
  }
  const list = loadNotifications(address);
  list.unshift({
    id: uid(),
    kind: "welcome",
    ref: "welcome",
    title: "Welcome to Proofly",
    body: "You are in. Join a campaign, finish the quests, and you are in the raffle.",
    createdAt: new Date().toISOString(),
    read: false,
  });
  saveNotifications(address, list);
}

export function addNotification(
  address: string | null,
  n: Omit<ProoflyNotification, "id" | "createdAt" | "read">
): void {
  if (typeof window === "undefined") return;
  const list = loadNotifications(address);
  if (n.ref && list.some((x) => x.ref === n.ref)) return;
  list.unshift({
    ...n,
    id: uid(),
    createdAt: new Date().toISOString(),
    read: false,
  });
  saveNotifications(address, list.slice(0, 50));
}

export function markAllRead(address: string | null): void {
  if (typeof window === "undefined") return;
  const list = loadNotifications(address).map((n) => ({ ...n, read: true }));
  saveNotifications(address, list);
}

export function unreadCount(address: string | null): number {
  return loadNotifications(address).filter((n) => !n.read).length;
}
