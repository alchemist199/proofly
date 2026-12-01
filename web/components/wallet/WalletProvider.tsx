"use client";

// Wallet state: Adena (Gno) only. The connected address IS the identity
// in Phase 1 (no password auth). Address persists in localStorage; on
// boot we silently reconnect if Adena is already established. A missing
// Adena install is a real "install Adena" state, never a fake connect.
//
// BUGFIX (2026-12-01, user-reported): Adena injects window.adena
// asynchronously, so a single mount-time check can run before the
// injection and stick the UI on "Install Adena" for the whole page
// lifetime. Clearing cookies and reloading does not help: it is a timing
// race, not stored state. We now poll until the injection appears, and
// the install button re-checks on every click.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ADENA_APP_URL,
  connectAdena,
  humanizeAdenaError,
  isAdenaInstalled,
  onAdenaAccountChanged,
  reconnectAdena,
} from "@/lib/adena";

interface WalletState {
  address: string | null;
  installed: boolean;
  connecting: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  refreshInstalled: () => boolean;
}

const WalletContext = createContext<WalletState | null>(null);
const LS_KEY = "questflow-wallet-address";

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [installed, setInstalled] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listenerOn = useRef(false);

  const refreshInstalled = useCallback(() => {
    const ok = isAdenaInstalled();
    setInstalled(ok);
    return ok;
  }, []);

  // Poll for late Adena injection: the extension can inject window.adena
  // after our first check. Keep checking every 500ms for up to 10s so a
  // slow inject never leaves the UI stuck on "Install Adena".
  useEffect(() => {
    if (refreshInstalled()) return;
    const timer = setInterval(() => {
      if (refreshInstalled()) clearInterval(timer);
    }, 500);
    const stop = setTimeout(() => clearInterval(timer), 10_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [refreshInstalled]);

  // Silent reconnect once Adena is detected (works when already established).
  useEffect(() => {
    if (!installed) return;
    const saved = typeof window !== "undefined" ? localStorage.getItem(LS_KEY) : null;
    if (!saved) return;
    reconnectAdena()
      .then(({ address: a }) => {
        setAddress(a);
        localStorage.setItem(LS_KEY, a);
      })
      .catch(() => {
        // Silent reconnect failed (Adena locked / not established).
        // Stay disconnected; the user can connect with one click.
        setAddress(null);
        localStorage.removeItem(LS_KEY);
      });
  }, [installed]);

  useEffect(() => {
    if (!installed || listenerOn.current) return;
    if (onAdenaAccountChanged((a) => {
      if (!a) {
        setAddress(null);
        localStorage.removeItem(LS_KEY);
      } else {
        setAddress(a);
        localStorage.setItem(LS_KEY, a);
      }
    })) {
      listenerOn.current = true;
    }
  }, [installed]);

  const connect = useCallback(async () => {
    setError(null);
    if (!refreshInstalled()) {
      setError("Adena wallet is not installed in this browser.");
      return;
    }
    setConnecting(true);
    try {
      const { address: a } = await connectAdena();
      setAddress(a);
      localStorage.setItem(LS_KEY, a);
    } catch (e) {
      setError(humanizeAdenaError(e));
    } finally {
      setConnecting(false);
    }
  }, [refreshInstalled]);

  const disconnect = useCallback(() => {
    setAddress(null);
    setError(null);
    localStorage.removeItem(LS_KEY);
  }, []);

  return (
    <WalletContext.Provider value={{ address, installed, connecting, error, connect, disconnect, refreshInstalled }}>
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}

export { ADENA_APP_URL };
