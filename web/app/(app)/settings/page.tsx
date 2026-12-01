"use client";

// Settings: your identity and the accounts bound to it. Your GNOT address
// in Adena is always the main address. Everything else binds to it.
//
// EVM, Solana, X, and Discord binds are real. EVM/Solana: connect
// the wallet, then sign one message proving you own it. X/Discord:
// authorize in the app, the tokens stay on the server, and the
// automatic check uses them when you click Verify on an automatic
// quest. The address and signature are saved on this device for now;
// server-side records land with signed auth.
//
// Google/email cannot be verified yet: it needs its own sign-in app
// set up first. What you type here is saved on this device and
// labeled clearly as not verified, never as verified.

import { useEffect, useState } from "react";
import { AtSign, Link2, Mail, MessageCircle, Send, Wallet } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import ConnectWallet from "@/components/wallet/ConnectWallet";
import TopNav from "@/components/layout/TopNav";
import ProfileAvatar from "@/components/profile/ProfileAvatar";
import { displayName, loadProfile, PROFILE_EVENT, type UserProfile } from "@/lib/profile";
import { shortAddr } from "@/lib/seed";
import {
  countBindings,
  loadBindings,
  saveBindings,
  type Bindings,
  type BoundText,
  type BoundWallet,
} from "@/lib/bindings";
import { connectEvmWallet, isEvmInstalled, signEvmBind } from "@/lib/evm";
import { connectSolanaWallet, isSolanaInstalled, signSolanaBind } from "@/lib/solana";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function shortWalletAddr(a: string): string {
  return a.length > 13 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a;
}

function humanizeBindError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (/user rejected|user denied|rejected/i.test(msg)) {
    return "You declined the wallet prompt. Nothing was bound.";
  }
  if (/no account/i.test(msg)) {
    return "The wallet returned no account. Try again.";
  }
  return "The wallet prompt failed. Try again.";
}

export default function SettingsPage() {
  const { address } = useWallet();
  const [bindings, setBindings] = useState<Bindings>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [profile, setProfile] = useState<UserProfile>({});
  const [xStatus, setXStatus] = useState<{ connected: boolean; username?: string } | null>(null);
  const [discordStatus, setDiscordStatus] = useState<{ connected: boolean; username?: string } | null>(null);

  // X and Discord sign-in land back here with ?x= / ?discord=
  // (connected, or a short reason). Read both at once, show them in
  // plain words, then clean the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const xq = params.get("x");
    const dq = params.get("discord");
    if (!xq && !dq) return;
    if (xq && xq !== "connected") {
      const messages: Record<string, string> = {
        denied: "You declined the X sign-in. Nothing was connected.",
        setup_needed: "X sign-in is not set up yet. The platform owner needs to add the X app keys first.",
        bad_state: "That X sign-in did not match. Try again.",
        bad_wallet: "Connect your GNOT wallet first, then connect X.",
        bad_callback: "X did not send us back properly. Try again.",
        already_linked: "That X account is already connected to another wallet. Disconnect it there first, or use a different X account.",
        x_refused: "X refused the sign-in. Try again.",
        x_unreachable: "We could not reach X. Try again in a bit.",
        no_db: "X sign-in needs the database. Try again in a bit.",
      };
      setError(messages[xq] ?? "Something went wrong with the X sign-in. Try again.");
    }
    if (dq && dq !== "connected") {
      const messages: Record<string, string> = {
        denied: "You declined the Discord sign-in. Nothing was connected.",
        setup_needed: "Discord sign-in is not set up yet. The platform owner needs to add the Discord app keys first.",
        bad_state: "That Discord sign-in did not match. Try again.",
        bad_wallet: "Connect your GNOT wallet first, then connect Discord.",
        bad_callback: "Discord did not send us back properly. Try again.",
        already_linked: "That Discord account is already connected to another wallet. Disconnect it there first, or use a different Discord account.",
        discord_refused: "Discord refused the sign-in. Try again.",
        discord_unreachable: "We could not reach Discord. Try again in a bit.",
        no_db: "Discord sign-in needs the database. Try again in a bit.",
      };
      setError(messages[dq] ?? "Something went wrong with the Discord sign-in. Try again.");
    }
    // "connected" needs no message: the row below shows the handle.
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (!address) {
      setBindings({});
      setProfile({});
      setXStatus(null);
      setDiscordStatus(null);
      return;
    }
    setBindings(loadBindings(address));
    setProfile(loadProfile(address));
    void fetch(`/api/auth/x/status?wallet=${encodeURIComponent(address)}`)
      .then((r) => r.json())
      .then((d) => setXStatus({ connected: !!d.connected, username: d.username }))
      .catch(() => setXStatus({ connected: false }));
    void fetch(`/api/auth/discord/status?wallet=${encodeURIComponent(address)}`)
      .then((r) => r.json())
      .then((d) => setDiscordStatus({ connected: !!d.connected, username: d.username }))
      .catch(() => setDiscordStatus({ connected: false }));
    const onProfile = () => setProfile(loadProfile(address));
    window.addEventListener(PROFILE_EVENT, onProfile);
    return () => window.removeEventListener(PROFILE_EVENT, onProfile);
  }, [address]);

  async function disconnectX() {
    if (!address || busy) return;
    setError(null);
    setBusy("x");
    try {
      await fetch("/api/auth/x/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletAddress: address }),
      });
      setXStatus({ connected: false });
    } catch {
      setError("Could not disconnect X. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function disconnectDiscord() {
    if (!address || busy) return;
    setError(null);
    setBusy("discord");
    try {
      await fetch("/api/auth/discord/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletAddress: address }),
      });
      setDiscordStatus({ connected: false });
    } catch {
      setError("Could not disconnect Discord. Try again.");
    } finally {
      setBusy(null);
    }
  }

  function update(next: Bindings) {
    if (!address) return;
    setBindings(next);
    saveBindings(address, next);
  }

  async function bindWallet(kind: "evm" | "solana") {
    if (!address || busy) return;
    setError(null);
    setBusy(kind);
    try {
      if (kind === "evm") {
        if (!isEvmInstalled()) {
          setError("No EVM wallet was found in this browser. Install MetaMask first, then try again.");
          return;
        }
        const wallet = await connectEvmWallet();
        const { message, signature } = await signEvmBind(wallet, address);
        const bound: BoundWallet = { address: wallet, signature, message, boundAt: new Date().toISOString() };
        update({ ...bindings, evm: bound });
      } else {
        if (!isSolanaInstalled()) {
          setError("No Solana wallet was found in this browser. Install Phantom first, then try again.");
          return;
        }
        const wallet = await connectSolanaWallet();
        const { message, signature } = await signSolanaBind(wallet, address);
        const bound: BoundWallet = { address: wallet, signature, message, boundAt: new Date().toISOString() };
        update({ ...bindings, solana: bound });
      }
    } catch (e) {
      setError(humanizeBindError(e));
    } finally {
      setBusy(null);
    }
  }

  function saveText(kind: "email", raw: string) {
    if (!address) return;
    const value = raw.trim();
    if (!value) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError("That email does not look right. Check it and try again.");
      return;
    }
    setError(null);
    const saved: BoundText = { value, verified: false, savedAt: new Date().toISOString() };
    update({ ...bindings, [kind]: saved });
    setEmailInput("");
  }

  // X and Discord live on the server, so the local count does not
  // see them: add one for each the server says is connected.
  const boundCount =
    countBindings(bindings) +
    (xStatus?.connected ? 1 : 0) +
    (discordStatus?.connected ? 1 : 0);

  return (
    <div>
      <TopNav title="Settings" subtitle="Your identity and connected accounts" />

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Your main address</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {address ? (
            <>
              <div className="flex items-center gap-4">
                <ProfileAvatar address={address} profile={profile} size={56} />
                <div>
                  <p className="font-display text-2xl uppercase leading-none tracking-wide">
                    {displayName(address, profile)}
                  </p>
                  <p className="mt-1 text-xs text-ink-soft">{address}</p>
                </div>
              </div>
              <p className="flex items-start gap-2 text-sm leading-relaxed">
                <Wallet className="mt-0.5 size-4 shrink-0 text-orange-600" />
                <span>
                  <span className="font-bold">{shortAddr(address)}</span> is your Proofly identity. Every
                  fee uses it, and every account below binds to it.
                </span>
              </p>
              <p className="text-sm">
                <a href="/dashboard" className="font-bold text-orange-700 hover:underline">
                  Change your name or photo on your profile →
                </a>
              </p>
            </>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-ink-soft">
                Connect your GNOT wallet first. Binds attach to it, so there is nothing to bind without it.
              </p>
              <ConnectWallet />
            </>
          )}
        </CardContent>
      </Card>

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>Connected accounts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <p className="text-sm text-ink-soft">
            {address ? `${boundCount} of 6 accounts bound.` : "Connect your GNOT wallet to start binding."}
          </p>

          {error && (
            <p className="rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
              {error}
            </p>
          )}

          {/* EVM wallet */}
          <div className="flex flex-col gap-3 rounded-lg border-2 border-ink bg-cream p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 font-bold">
                <Link2 className="size-4 text-orange-600" /> EVM wallet
                {bindings.evm ? (
                  <span className="text-xs font-bold text-emerald-700">Connected</span>
                ) : (
                  <span className="text-xs font-bold text-ink-soft">Not connected</span>
                )}
              </p>
              {bindings.evm && (
                <p className="mt-1 break-all text-xs font-bold">{shortWalletAddr(bindings.evm.address)}</p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {bindings.evm ? (
                <button
                  type="button"
                  disabled={!address}
                  onClick={() => update({ ...bindings, evm: undefined })}
                  className="rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold hover:bg-cream disabled:opacity-50"
                >
                  Remove
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!address || busy === "evm"}
                  onClick={() => void bindWallet("evm")}
                  className="rounded-lg border-2 border-ink bg-orange-500 px-3 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400 disabled:opacity-50"
                >
                  {busy === "evm" ? "Waiting for wallet…" : "Connect"}
                </button>
              )}
            </div>
          </div>

          {/* Solana wallet */}
          <div className="flex flex-col gap-3 rounded-lg border-2 border-ink bg-cream p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 font-bold">
                <Link2 className="size-4 text-orange-600" /> Solana wallet
                {bindings.solana ? (
                  <span className="text-xs font-bold text-emerald-700">Connected</span>
                ) : (
                  <span className="text-xs font-bold text-ink-soft">Not connected</span>
                )}
              </p>
              {bindings.solana && (
                <p className="mt-1 break-all text-xs font-bold">{shortWalletAddr(bindings.solana.address)}</p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {bindings.solana ? (
                <button
                  type="button"
                  disabled={!address}
                  onClick={() => update({ ...bindings, solana: undefined })}
                  className="rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold hover:bg-cream disabled:opacity-50"
                >
                  Remove
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!address || busy === "solana"}
                  onClick={() => void bindWallet("solana")}
                  className="rounded-lg border-2 border-ink bg-orange-500 px-3 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400 disabled:opacity-50"
                >
                  {busy === "solana" ? "Waiting for wallet…" : "Connect"}
                </button>
              )}
            </div>
          </div>

          {/* Google / email */}
          <div className="flex flex-col gap-3 rounded-lg border-2 border-ink bg-cream p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 font-bold">
                <Mail className="size-4 text-orange-600" /> Google / email
                {bindings.email ? (
                  <span className="text-xs font-bold text-orange-700">Saved, not verified yet</span>
                ) : (
                  <span className="text-xs font-bold text-ink-soft">Not connected</span>
                )}
              </p>
              {bindings.email && <p className="mt-1 break-all text-xs font-bold">{bindings.email.value}</p>}
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
              {bindings.email ? (
                <button
                  type="button"
                  disabled={!address}
                  onClick={() => update({ ...bindings, email: undefined })}
                  className="rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold hover:bg-cream disabled:opacity-50"
                >
                  Remove
                </button>
              ) : (
                <>
                  <input
                    type="email"
                    value={emailInput}
                    disabled={!address}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@email.com"
                    className="w-full rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm disabled:opacity-50 sm:w-52"
                  />
                  <button
                    type="button"
                    disabled={!address || !emailInput.trim()}
                    onClick={() => saveText("email", emailInput)}
                    className="rounded-lg border-2 border-ink bg-orange-500 px-3 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400 disabled:opacity-50"
                  >
                    Save
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Twitter */}
          <div className="flex flex-col gap-3 rounded-lg border-2 border-ink bg-cream p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 font-bold">
                <AtSign className="size-4 text-orange-600" /> Twitter
                {xStatus?.connected ? (
                  <span className="text-xs font-bold text-emerald-700">Connected</span>
                ) : (
                  <span className="text-xs font-bold text-ink-soft">Not connected</span>
                )}
              </p>
              {xStatus?.connected && xStatus.username && (
                <p className="mt-1 break-all text-xs font-bold">@{xStatus.username}</p>
              )}
              {!xStatus?.connected && (
                <p className="mt-1 text-xs text-ink-soft">
                  Connect X to verify follow quests automatically.
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {xStatus?.connected ? (
                <button
                  type="button"
                  disabled={!address || busy === "x"}
                  onClick={() => void disconnectX()}
                  className="rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold hover:bg-cream disabled:opacity-50"
                >
                  {busy === "x" ? "Removing…" : "Remove"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!address || busy === "x"}
                  onClick={() => {
                    window.location.href = `/api/auth/x/start?wallet=${encodeURIComponent(address ?? "")}`;
                  }}
                  className="rounded-lg border-2 border-ink bg-orange-500 px-3 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400 disabled:opacity-50"
                >
                  Connect
                </button>
              )}
            </div>
          </div>

          {/* Discord */}
          <div className="flex flex-col gap-3 rounded-lg border-2 border-ink bg-cream p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 font-bold">
                <MessageCircle className="size-4 text-orange-600" /> Discord
                {discordStatus?.connected ? (
                  <span className="text-xs font-bold text-emerald-700">Connected</span>
                ) : (
                  <span className="text-xs font-bold text-ink-soft">Not connected</span>
                )}
              </p>
              {discordStatus?.connected && discordStatus.username && (
                <p className="mt-1 break-all text-xs font-bold">@{discordStatus.username}</p>
              )}
              {!discordStatus?.connected && (
                <p className="mt-1 text-xs text-ink-soft">
                  Connect Discord to verify server join quests automatically.
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {discordStatus?.connected ? (
                <button
                  type="button"
                  disabled={!address || busy === "discord"}
                  onClick={() => void disconnectDiscord()}
                  className="rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold hover:bg-cream disabled:opacity-50"
                >
                  {busy === "discord" ? "Removing…" : "Remove"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!address || busy === "discord"}
                  onClick={() => {
                    window.location.href = `/api/auth/discord/start?wallet=${encodeURIComponent(address ?? "")}`;
                  }}
                  className="rounded-lg border-2 border-ink bg-orange-500 px-3 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400 disabled:opacity-50"
                >
                  Connect
                </button>
              )}
            </div>
          </div>

          {/* Telegram */}
          <div className="flex flex-col gap-3 rounded-lg border-2 border-ink bg-cream p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 font-bold">
                <Send className="size-4 text-orange-600" /> Telegram
                <span className="text-xs font-bold text-ink-soft">Soon</span>
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
