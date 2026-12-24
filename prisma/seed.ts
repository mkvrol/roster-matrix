// ──────────────────────────────────────────────
// Roster Matrix — Seed Script
// Adds the 32 teams and the free-access user. Safe to run on a live database:
// it never deletes anything, and it never writes made-up data.
// ──────────────────────────────────────────────

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { TEAMS } from "./seed-data";

const prisma = new PrismaClient();

async function main() {
  for (const t of TEAMS) {
    const data = {
      name: t.name,
      abbreviation: t.abbrev,
      city: t.city,
      division: t.division,
      conference: t.conference,
      primaryColor: t.primaryColor,
      secondaryColor: t.secondaryColor,
    };
    await prisma.team.upsert({
      where: { nhlApiId: t.nhlApiId },
      create: { nhlApiId: t.nhlApiId, ...data },
      update: data,
    });
  }

  // Public on purpose: this is the account every visitor uses
  const passwordHash = await bcrypt.hash("demo2025", 10);
  await prisma.user.upsert({
    where: { email: "demo@rostermatrix.app" },
    create: {
      email: "demo@rostermatrix.app",
      name: "Guest",
      passwordHash,
      role: "ANALYST",
      emailVerified: new Date(),
    },
    update: { passwordHash },
  });

  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password } = process.env;
  if (email && password) {
    const hash = await bcrypt.hash(password, 10);
    await prisma.user.upsert({
      where: { email },
      create: { email, name: "Admin", passwordHash: hash, role: "ADMIN", emailVerified: new Date() },
      update: { passwordHash: hash, role: "ADMIN" },
    });
  }
  console.log(`Seeded ${TEAMS.length} teams and the free-access user.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
