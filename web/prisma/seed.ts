// Prisma seed: inserts the same 4 campaigns as lib/seed.ts into the
// real database. Run with `npx prisma db seed` after `prisma db push`.
// Reward pools here are SEED values for local development, not funded
// on-chain pools. Run again is safe: upserts by campaign title.

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { SEED_CAMPAIGNS } from "../lib/seed";

// Prisma 7: the client needs an explicit driver adapter. The connection
// string comes from DATABASE_URL in .env (loaded by the Prisma CLI / tsx).
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  for (const c of SEED_CAMPAIGNS) {
    const creator = await prisma.user.upsert({
      where: { walletAddress: c.creatorWallet },
      update: {},
      create: {
        username: c.projectName.toLowerCase().replace(/[^a-z0-9]+/g, ""),
        walletAddress: c.creatorWallet,
        role: "CREATOR",
      },
    });

    const project = await prisma.project.upsert({
      where: { id: `seed-${c.id}` },
      update: {},
      create: {
        id: `seed-${c.id}`,
        name: c.projectName,
        description: c.projectDescription,
        ownerId: creator.id,
        walletAddress: c.creatorWallet,
      },
    });

    const campaign = await prisma.campaign.upsert({
      where: { id: `seed-${c.id}` },
      update: {},
      create: {
        id: `seed-${c.id}`,
        projectId: project.id,
        creatorId: creator.id,
        title: c.title,
        description: c.description,
        category: c.category,
        rewardPoolGnot: c.rewardPoolGnot,
        rewardToken: c.rewardToken,
        winnerCount: c.winnerCount,
        raffleFeeGnot: c.raffleFeeGnot,
        feeDestination: "PLATFORM",
        gasBudgetGnot: c.gasBudgetGnot,
        status: "ACTIVE",
        startDate: new Date(c.startDate),
        endDate: new Date(c.endDate),
      },
    });

    for (const q of c.quests) {
      await prisma.quest.upsert({
        where: { id: `seed-${q.id}` },
        update: {},
        create: {
          id: `seed-${q.id}`,
          campaignId: campaign.id,
          title: q.title,
          description: q.description,
          taskType: q.taskType.toUpperCase() as "SOCIAL" | "ONCHAIN" | "KNOWLEDGE" | "CONTRIBUTION",
          verificationType: q.verificationType.toUpperCase() as "AUTOMATIC" | "MANUAL",
          required: q.required,
          xpReward: q.xpReward,
          taskConfig: { note: q.taskConfig },
        },
      });
    }
    console.log(`seeded campaign: ${c.title}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
