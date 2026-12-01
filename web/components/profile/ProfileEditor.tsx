"use client";

// Edit your display name and photo. Saved on this device, attached to
// your GNOT address. The name shows wherever your address shows now
// (header, profile, leaderboard). The photo is downscaled to 256px
// before saving, so it stays small in storage.

import { useEffect, useRef, useState } from "react";
import { Camera, Trash2 } from "lucide-react";
import { useWallet } from "@/components/wallet/WalletProvider";
import {
  downscalePhoto,
  loadProfile,
  saveProfile,
  shortAddr,
  validateUsername,
  type UserProfile,
} from "@/lib/profile";
import ProfileAvatar from "@/components/profile/ProfileAvatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const MAX_FILE_BYTES = 500 * 1024;

export default function ProfileEditor() {
  const { address } = useWallet();
  const [profile, setProfile] = useState<UserProfile>({});
  const [nameInput, setNameInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!address) {
      setProfile({});
      setNameInput("");
      return;
    }
    const p = loadProfile(address);
    setProfile(p);
    setNameInput(p.username ?? "");
  }, [address]);

  if (!address) return null;

  function store(next: UserProfile) {
    setProfile(next);
    saveProfile(address as string, next);
  }

  function saveName() {
    const err = validateUsername(nameInput);
    if (err) {
      setError(err);
      setSaved(false);
      return;
    }
    setError(null);
    store({ ...profile, username: nameInput.trim() });
    setSaved(true);
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    setSaved(false);
    if (!file.type.startsWith("image/")) {
      setError("That is not an image. Pick a JPG or PNG file.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError("That photo is too big. Pick one under 500 KB.");
      return;
    }
    setBusy(true);
    try {
      const dataUrl = await downscalePhoto(file);
      store({ ...profile, photo: dataUrl });
      setSaved(true);
    } catch {
      setError("That file could not be read as an image. Try another one.");
    } finally {
      setBusy(false);
    }
  }

  function removePhoto() {
    const next = { ...profile };
    delete next.photo;
    store(next);
    setSaved(true);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your profile</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center gap-4">
          <ProfileAvatar address={address} profile={profile} size={64} />
          <div>
            <p className="font-display text-2xl uppercase leading-none tracking-wide">
              {profile.username?.trim() ?? shortAddr(address)}
            </p>
            <p className="mt-1 break-all text-xs text-ink-soft">{address}</p>
            <p className="mt-1 text-xs text-ink-soft">
              Your name and photo only live on this device for now.
            </p>
          </div>
        </div>

        {error && (
          <p className="rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
            {error}
          </p>
        )}
        {saved && !error && (
          <p className="text-sm font-bold text-emerald-700">Saved.</p>
        )}

        <div>
          <label htmlFor="profile-username" className="text-sm font-bold">
            Username
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="profile-username"
              type="text"
              value={nameInput}
              maxLength={24}
              onChange={(e) => {
                setNameInput(e.target.value);
                setSaved(false);
              }}
              placeholder="Your name, 3 to 24 characters"
              className="w-full rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={saveName}
              className="shrink-0 rounded-lg border-2 border-ink bg-orange-500 px-3 py-2 text-sm font-bold shadow-[3px_3px_0_#111111] hover:bg-orange-400"
            >
              Save name
            </button>
          </div>
        </div>

        <div>
          <p className="text-sm font-bold">Photo</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                void onPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold hover:bg-cream disabled:opacity-50"
            >
              <Camera className="size-4" />
              {busy ? "Reading photo…" : profile.photo ? "Change photo" : "Upload photo"}
            </button>
            {profile.photo && (
              <button
                type="button"
                onClick={removePhoto}
                className="inline-flex items-center gap-2 rounded-lg border-2 border-ink bg-white px-3 py-2 text-sm font-bold hover:bg-cream"
              >
                <Trash2 className="size-4" /> Remove photo
              </button>
            )}
            <span className="text-xs text-ink-soft">JPG or PNG, under 500 KB, shrunk to 256px.</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
