"use server";

import { revalidatePath } from "next/cache";
import { verifyAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  cleanupOldJobs,
  getCleanupCountMatrix,
  getCleanupPreview,
  getDefaultCleanupRules,
  validateCleanupRules,
  type CleanupCountMatrix,
  type CleanupPreview,
  type CleanupRule,
} from "@/lib/job-cleanup";

export async function getJobCleanupPreview(
  rules: CleanupRule[] = getDefaultCleanupRules()
): Promise<{ ok: true; preview: CleanupPreview } | { ok: false; error: string }> {
  await verifyAuth();

  const validation = validateCleanupRules(rules);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  try {
    const preview = await getCleanupPreview(prisma.job, rules);
    return { ok: true, preview };
  } catch {
    return { ok: false, error: "Failed to load cleanup preview." };
  }
}

export async function runJobCleanup(
  rules: CleanupRule[]
): Promise<
  | { ok: true; deletedCount: number; matrix: CleanupCountMatrix }
  | { ok: false; error: string }
> {
  await verifyAuth();

  const validation = validateCleanupRules(rules);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  try {
    const result = await cleanupOldJobs(prisma.job, rules);
    const matrix = await getCleanupCountMatrix(prisma.job);
    revalidatePath("/");
    revalidatePath("/settings/cleanup");
    return { ok: true, deletedCount: result.deletedCount, matrix };
  } catch {
    return { ok: false, error: "Failed to delete old job offers." };
  }
}
