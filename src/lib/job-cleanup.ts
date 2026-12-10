export const CLEANUP_ALLOWED_STATUSES = ["EXPIRED", "REJECTED"] as const;
export type CleanupStatus = (typeof CLEANUP_ALLOWED_STATUSES)[number];

export const CLEANUP_DAY_OPTIONS = [7, 14, 30] as const;
export type CleanupDayOption = (typeof CLEANUP_DAY_OPTIONS)[number];
export type CleanupCountMatrix = Record<
  CleanupStatus,
  Record<CleanupDayOption, number>
>;
export const CLEANUP_DEFAULT_DAYS: Record<CleanupStatus, CleanupDayOption> = {
  EXPIRED: 14,
  REJECTED: 30,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_CLEANUP_DAYS = 3650;

export interface CleanupRule {
  status: CleanupStatus;
  olderThanDays: number;
}

export interface ValidatedCleanupRule extends CleanupRule {
  cutoff: Date;
}

export interface CleanupPreview {
  rules: CleanupRule[];
  total: number;
  byStatus: Record<CleanupStatus, number>;
}

export type CleanupStatusWhere =
  | {
      applicationStatus: "EXPIRED";
      OR: [
        { expiredAt: { lt: Date } },
        { expiredAt: null; createdAt: { lt: Date } },
      ];
    }
  | {
      applicationStatus: "REJECTED";
      rejectedAt: { lt: Date };
    };

export interface CleanupJobStore {
  count(args: { where: CleanupStatusWhere }): Promise<number>;
  deleteMany(args: {
    where: { OR: CleanupStatusWhere[] };
  }): Promise<{ count: number }>;
}

export function parseRetentionDays(
  raw: string | undefined,
  fallback: number
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid retention days value: "${raw}". Expected a positive integer.`
    );
  }
  return Number.parseInt(trimmed, 10);
}

export function getDefaultCleanupRules(): CleanupRule[] {
  return CLEANUP_ALLOWED_STATUSES.map((status) => ({
    status,
    olderThanDays: CLEANUP_DEFAULT_DAYS[status],
  }));
}

export function validateCleanupRules(
  rules: readonly CleanupRule[] = getDefaultCleanupRules(),
  now: number = Date.now()
): { ok: true; data: ValidatedCleanupRule[] } | { ok: false; error: string } {
  if (!Array.isArray(rules) || rules.length === 0) {
    return {
      ok: false,
      error: "Select at least one status to clean up.",
    };
  }

  const seen = new Set<CleanupStatus>();
  const validated: ValidatedCleanupRule[] = [];

  for (const rule of rules) {
    if (
      !rule ||
      !(CLEANUP_ALLOWED_STATUSES as readonly string[]).includes(rule.status)
    ) {
      return {
        ok: false,
        error: "Only Expired and Rejected offers can be cleaned up.",
      };
    }

    if (seen.has(rule.status)) {
      continue;
    }

    if (
      typeof rule.olderThanDays !== "number" ||
      !Number.isInteger(rule.olderThanDays) ||
      rule.olderThanDays < 1 ||
      rule.olderThanDays > MAX_CLEANUP_DAYS
    ) {
      return {
        ok: false,
        error: `Retention period must be a whole number between 1 and ${MAX_CLEANUP_DAYS} days.`,
      };
    }

    seen.add(rule.status);
    validated.push({
      status: rule.status,
      olderThanDays: rule.olderThanDays,
      cutoff: new Date(now - rule.olderThanDays * MS_PER_DAY),
    });
  }

  if (validated.length === 0) {
    return {
      ok: false,
      error: "Select at least one status to clean up.",
    };
  }

  return { ok: true, data: validated };
}

export function buildCleanupRuleWhere(
  rule: ValidatedCleanupRule
): CleanupStatusWhere {
  if (rule.status === "EXPIRED") {
    return {
      applicationStatus: "EXPIRED",
      OR: [
        { expiredAt: { lt: rule.cutoff } },
        { expiredAt: null, createdAt: { lt: rule.cutoff } },
      ],
    };
  }
  return {
    applicationStatus: "REJECTED",
    rejectedAt: { lt: rule.cutoff },
  };
}

export function buildCleanupWhere(validated: readonly ValidatedCleanupRule[]): {
  OR: CleanupStatusWhere[];
} {
  return {
    OR: validated.map(buildCleanupRuleWhere),
  };
}

export async function getCleanupPreview(
  store: Pick<CleanupJobStore, "count">,
  rules: readonly CleanupRule[] = getDefaultCleanupRules(),
  now?: number
): Promise<CleanupPreview> {
  const validation = validateCleanupRules(rules, now);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const byStatus: Record<CleanupStatus, number> = {
    EXPIRED: 0,
    REJECTED: 0,
  };

  const counts = await Promise.all(
    validation.data.map(async (rule) => ({
      status: rule.status,
      count: await store.count({
        where: buildCleanupRuleWhere(rule),
      }),
    }))
  );

  let total = 0;
  for (const entry of counts) {
    byStatus[entry.status] = entry.count;
    total += entry.count;
  }

  return {
    rules: validation.data.map(({ status, olderThanDays }) => ({
      status,
      olderThanDays,
    })),
    total,
    byStatus,
  };
}

export async function getCleanupCountMatrix(
  store: Pick<CleanupJobStore, "count">,
  now: number = Date.now()
): Promise<CleanupCountMatrix> {
  const matrix: CleanupCountMatrix = {
    EXPIRED: { 7: 0, 14: 0, 30: 0 },
    REJECTED: { 7: 0, 14: 0, 30: 0 },
  };

  const queries = CLEANUP_ALLOWED_STATUSES.flatMap((status) =>
    CLEANUP_DAY_OPTIONS.map(async (days) => {
      const cutoff = new Date(now - days * MS_PER_DAY);
      const count = await store.count({
        where: buildCleanupRuleWhere({ status, olderThanDays: days, cutoff }),
      });
      matrix[status][days] = count;
    })
  );

  await Promise.all(queries);
  return matrix;
}

export async function cleanupOldJobs(
  store: Pick<CleanupJobStore, "deleteMany">,
  rules: readonly CleanupRule[] = getDefaultCleanupRules(),
  now?: number
): Promise<{ deletedCount: number; rules: CleanupRule[] }> {
  const validation = validateCleanupRules(rules, now);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const result = await store.deleteMany({
    where: buildCleanupWhere(validation.data),
  });

  return {
    deletedCount: result.count,
    rules: validation.data.map(({ status, olderThanDays }) => ({
      status,
      olderThanDays,
    })),
  };
}
