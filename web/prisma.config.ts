// The Prisma 7 CLI evaluates this file before it loads .env, so load it
// here first. Without this, env("DATABASE_URL") throws PrismaConfigEnvError.
import "dotenv/config";
import { defineConfig, env } from "prisma/config";

// Prisma 7 moved the database connection URL out of schema.prisma and into
// this file. The CLI (generate / db push / db seed) reads it from here.
// The PrismaClient itself gets its connection via the pg adapter in
// prisma/seed.ts (and later in lib/db.ts).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Fall back to the local dev URL so `prisma generate` (postinstall on
    // Vercel, where no DATABASE_URL exists) does not throw. Runtime pages
    // read seed data in Phase 1; the DB URL is only used by db/seed commands.
    url: process.env.DATABASE_URL ?? "postgresql://questflow:questflow@localhost:5432/questflow",
  },
});
