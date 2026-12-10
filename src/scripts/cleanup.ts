import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import { prisma } from "../lib/prisma";
import {
  CLEANUP_DEFAULT_DAYS,
  cleanupOldJobs,
  parseRetentionDays,
  validateCleanupRules,
  type CleanupRule,
} from "../lib/job-cleanup";

async function main() {
  const rules: CleanupRule[] = [
    {
      status: "EXPIRED",
      olderThanDays: parseRetentionDays(
        process.env.CLEANUP_EXPIRED_DAYS,
        CLEANUP_DEFAULT_DAYS.EXPIRED
      ),
    },
    {
      status: "REJECTED",
      olderThanDays: parseRetentionDays(
        process.env.CLEANUP_REJECTED_DAYS,
        CLEANUP_DEFAULT_DAYS.REJECTED
      ),
    },
  ];

  const validation = validateCleanupRules(rules);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  try {
    const result = await cleanupOldJobs(prisma.job, rules);
    const summary = result.rules
      .map((r) => `${r.status} (>${r.olderThanDays}d)`)
      .join(", ");
    console.log(
      `[cleanup] Deleted ${result.deletedCount} job offer(s) matching ${summary}.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("[cleanup] Failed:", error);
  process.exitCode = 1;
});
