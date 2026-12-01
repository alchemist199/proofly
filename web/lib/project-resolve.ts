// Project resolution, server only (2026-12-01, user order).
// There is no project picker anymore: the creator just types the
// project name in the quest form, and the API finds the creator's
// project with that exact name or creates it. Reusing a project
// refreshes its presentation (description, logo, banner) from the
// latest form, so one project row per (wallet, name) stays current.

import type { PrismaClient } from "@prisma/client";

export async function resolveProject(
  db: PrismaClient,
  opts: {
    walletAddress: string;
    ownerId: string;
    name: string;
    description: string;
    logo?: string;
    bannerUrl?: string;
    // Banner crop position, CSS object-position like "50% 30%".
    bannerPosition?: string;
  }
): Promise<{ id: string }> {
  const existing = await db.project.findFirst({
    where: { walletAddress: opts.walletAddress, name: opts.name },
    select: { id: true },
  });
  if (existing) {
    // Refresh the presentation from the latest form, but an empty
    // logo/banner field never wipes one that is already stored.
    await db.project.update({
      where: { id: existing.id },
      data: {
        description: opts.description,
        ...(opts.logo ? { logo: opts.logo } : {}),
        ...(opts.bannerUrl ? { bannerUrl: opts.bannerUrl } : {}),
        ...(opts.bannerPosition ? { bannerPosition: opts.bannerPosition } : {}),
      },
    });
    return existing;
  }
  return db.project.create({
    data: {
      name: opts.name,
      description: opts.description,
      logo: opts.logo ?? null,
      bannerUrl: opts.bannerUrl ?? null,
      bannerPosition: opts.bannerPosition ?? null,
      ownerId: opts.ownerId,
      walletAddress: opts.walletAddress,
    },
    select: { id: true },
  });
}
