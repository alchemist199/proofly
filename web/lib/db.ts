// Prisma client access (Phase 2).
// - Lazy singleton: the client is only constructed when DATABASE_URL is set.
// - On Vercel there is no DATABASE_URL, so getDb() returns null and every
//   public read falls back to the seed module (lib/campaigns.ts). Nothing
//   at import time touches the network, so `next build` on Vercel is safe.
// - When DATABASE_URL is set but the server is unreachable, queries throw
//   and callers catch them and fall back to seed. Never let a DB call
//   crash a public page.

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient | null;
};

export function getDb(): PrismaClient | null {
  if (globalForPrisma.prisma !== undefined) return globalForPrisma.prisma;
  const url = process.env.DATABASE_URL;
  if (!url) {
    globalForPrisma.prisma = null;
    return null;
  }
  // A localhost URL can never be reached from a Vercel serverless
  // function. Next.js inlines .env values into the server bundle at
  // build time, so the local dev URL ended up baked into production
  // and every query failed with "Can't reach database server at
  // 127.0.0.1:5432", which surfaced as a red "Failed to read
  // campaigns." banner on the Creator dashboard. On Vercel, treat a
  // localhost URL as "no database" instead of failing every query.
  // Local dev is unaffected: VERCEL is not set there.
  if (
    process.env.VERCEL === "1" &&
    (url.includes("localhost") || url.includes("127.0.0.1"))
  ) {
    globalForPrisma.prisma = null;
    return null;
  }
  try {
    const adapter = new PrismaPg({ connectionString: url });
    globalForPrisma.prisma = new PrismaClient({ adapter });
  } catch {
    globalForPrisma.prisma = null;
  }
  return globalForPrisma.prisma;
}

export function dbAvailable(): boolean {
  return getDb() !== null;
}
