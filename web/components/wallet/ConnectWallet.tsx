"use client";

// Adena connect button for the top nav. Three honest states only:
// connected (your photo + name, or short address + disconnect), not
// installed (link to adena.app), and ready to connect. Never shows a
// fake address.
//
// The "Install Adena" button re-checks for the extension on every click:
// Adena injects window.adena asynchronously, so the first check can miss
// it. If the extension is actually there, the button connects instead of
// sending the user to adena.app.

import { useEffect, useState } from "react";
import { LogOut, Wallet } from "lucide-react";
import { ADENA_APP_URL, useWallet } from "@/components/wallet/WalletProvider";
import ProfileAvatar from "@/components/profile/ProfileAvatar";
import { displayName, loadProfile, PROFILE_EVENT, type UserProfile } from "@/lib/profile";
import { Button } from "@/components/ui/button";

export default function ConnectWallet() {
  const { address, installed, connecting, error, connect, disconnect, refreshInstalled } = useWallet();
  const [profile, setProfile] = useState<UserProfile>({});

  useEffect(() => {
    setProfile(address ? loadProfile(address) : {});
    const onProfile = () => setProfile(address ? loadProfile(address) : {});
    window.addEventListener(PROFILE_EVENT, onProfile);
    return () => window.removeEventListener(PROFILE_EVENT, onProfile);
  }, [address]);

  if (address) {
    return (
      <div className="flex items-center gap-2">
        <ProfileAvatar address={address} profile={profile} size={32} />
        <span className="hidden text-xs font-bold text-ink md:inline-block">
          {displayName(address, profile)}
        </span>
        <Button variant="ghost" size="sm" onClick={disconnect} title="Disconnect wallet">
          <LogOut />
          <span className="hidden lg:inline">Disconnect</span>
        </Button>
      </div>
    );
  }

  if (!installed) {
    const handleInstallClick = () => {
      // Re-check before assuming Adena is missing; if it injected late,
      // connect right away instead of opening adena.app.
      if (refreshInstalled()) {
        void connect();
        return;
      }
      window.open(ADENA_APP_URL, "_blank", "noreferrer");
    };
    return (
      <Button size="sm" onClick={handleInstallClick}>
        <Wallet />
        Install Adena
      </Button>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button onClick={connect} disabled={connecting} size="sm">
        <Wallet />
        {connecting ? "Connecting…" : "Connect Adena"}
      </Button>
      {error && <span className="max-w-56 text-right text-xs font-medium text-rose-600">{error}</span>}
    </div>
  );
}
