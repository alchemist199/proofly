"use client";

// Round avatar: your photo when you set one, otherwise the first
// letter of your username (or address). Nothing is fetched from a
// server; the photo is the data URL saved on this device.

import { displayName, type UserProfile } from "@/lib/profile";

export default function ProfileAvatar({
  address,
  profile,
  size = 40,
}: {
  address: string;
  profile?: UserProfile;
  size?: number;
}) {
  const name = displayName(address, profile);
  const initial = (profile?.username?.trim() ? profile.username.trim() : address)
    .replace(/^g1/, "")
    .charAt(0)
    .toUpperCase();
  if (profile?.photo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={profile.photo}
        alt={name}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="shrink-0 rounded-full border-2 border-ink object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-full border-2 border-ink bg-orange-500 font-display text-lg leading-none text-ink"
    >
      {initial}
    </span>
  );
}
