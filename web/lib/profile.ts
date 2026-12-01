// Your display profile: username + photo, saved on this device
// (localStorage, keyed by the primary GNOT address), same pattern as
// the account binds. The Prisma User table does have a username field,
// but writing it from the browser would need signed auth first, so the
// server copy waits for that. Nothing here is shared with anyone else
// until then: the name and photo only show in this browser.

export interface UserProfile {
  username?: string;
  photo?: string; // data URL, downscaled to max 256x256 before saving
}

const PREFIX = "questflow-profile:";
export const PROFILE_EVENT = "questflow:profile";

export function loadProfile(gnot: string | null): UserProfile {
  if (typeof window === "undefined" || !gnot) return {};
  try {
    const raw = localStorage.getItem(PREFIX + gnot);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveProfile(gnot: string, p: UserProfile): void {
  try {
    localStorage.setItem(PREFIX + gnot, JSON.stringify(p));
  } catch {
    // Storage full or blocked: the profile just doesn't persist.
  }
  window.dispatchEvent(new CustomEvent(PROFILE_EVENT));
}

export function displayName(address: string, profile?: UserProfile): string {
  return profile?.username?.trim() ? profile.username.trim() : shortAddr(address);
}

export function shortAddr(addr: string): string {
  return addr.length > 13 ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : addr;
}

/** Username rules: 3 to 24 characters. Returns the error, or null when it passes. */
export function validateUsername(raw: string): string | null {
  const name = raw.trim();
  if (!name) return "Type a username first.";
  if (name.length < 3) return "Username needs at least 3 characters.";
  if (name.length > 24) return "Username is too long. Keep it under 24 characters.";
  return null;
}

/** Downscale an image file to max 256x256 and return a JPEG data URL. */
export function downscalePhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const max = 256;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Could not read this image."));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file is not a readable image."));
    };
    img.src = url;
  });
}

/** Only these types may be uploaded as a banner or photo. */
export const UPLOADABLE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export function isUploadableImage(file: File): boolean {
  return (UPLOADABLE_IMAGE_TYPES as readonly string[]).includes(file.type);
}

/**
 * Downscale a project banner to max 1200px wide and return a JPEG
 * data URL (quality 0.8, target under ~1MB). Same canvas pattern as
 * downscalePhoto, only wider. The caller shows a temporary object URL
 * first, so the preview appears instantly, then swaps in this result.
 */
export function downscaleBanner(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxWidth = 1200;
      const scale = Math.min(1, maxWidth / img.width);
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Could not read this image."));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file is not a readable image."));
    };
    img.src = url;
  });
}
