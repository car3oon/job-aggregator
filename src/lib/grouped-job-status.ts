import { prisma } from "@/lib/prisma";
import { parseAppliedDateInput } from "@/lib/applied-date";
import {
  resolveGroupApplicationState,
  resolveGroupMemberIds,
  type JobApplicationStatus,
} from "@/lib/job-grouping";

export const MAX_BULK_STATUS_JOB_IDS = 50;

export interface CustomStatusTimestamps {
  rejectedAt?: string | Date | null;
  expiredAt?: string | Date | null;
}

function parseRestoreTimestamp(
  value: string | Date,
  fieldLabel: string,
): { ok: true; date: Date } | { ok: false; error: string } {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false, error: `Invalid ${fieldLabel} timestamp.` };
  }
  if (parsed.getUTCFullYear() < 2000 || parsed.getTime() > Date.now() + 60_000) {
    return { ok: false, error: `${fieldLabel} timestamp is out of range.` };
  }
  return { ok: true, date: parsed };
}

export type GroupedJobStatusResult =
  | { success: false; message: string }
  | {
      success: true;
      updatedCount: number;
      title: string;
      company: string | null;
      applicationStatus: JobApplicationStatus;
      appliedAt: Date | null;
      rejectedAt: Date | null;
      expiredAt: Date | null;
    };

export function buildGroupCandidateWhere(target: {
  applicationStatus: JobApplicationStatus;
  expiredAt: Date | null;
}) {
  if (target.applicationStatus === "EXPIRED") {
    return { applicationStatus: "EXPIRED" as const };
  }
  if (
    target.applicationStatus === "REJECTED" ||
    target.applicationStatus === "APPLIED"
  ) {
    return {
      OR: [
        { expiredAt: null, applicationStatus: { not: "EXPIRED" as const } },
        { applicationStatus: target.applicationStatus },
      ],
    };
  }
  if (target.expiredAt === null) {
    return { expiredAt: null, applicationStatus: { not: "EXPIRED" as const } };
  }
  return {
    OR: [
      { expiredAt: null, applicationStatus: { not: "EXPIRED" as const } },
      { expiredAt: { not: null }, applicationStatus: target.applicationStatus },
    ],
  };
}

export type BulkGroupedJobStatusResult =
  | { success: false; message: string }
  | {
      success: true;
      updatedCount: number;
      updatedGroupCount: number;
      preservedAppliedCount: number;
    };

const VALID_STATUSES: JobApplicationStatus[] = [
  "INBOX",
  "SAVED",
  "APPLIED",
  "REJECTED",
  "EXPIRED",
];

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function applyStatusInTransaction(
  transaction: TransactionClient,
  jobId: string,
  status: JobApplicationStatus,
  dates: {
    appliedAt: Date | null;
    expiredAt: Date | null;
    rejectedAt: Date | null;
  },
  skipIfSameStatus = false,
): Promise<{
  result: GroupedJobStatusResult;
  updatedIds: string[];
}> {
  const target = await transaction.job.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      title: true,
      company: true,
      source: true,
      url: true,
      createdAt: true,
      expiredAt: true,
      rejectedAt: true,
      applicationStatus: true,
      appliedAt: true,
    },
  });

  if (!target) {
    return {
      result: {
        success: false as const,
        message: "The job offer could not be found.",
      },
      updatedIds: [],
    };
  }

  // Offers without a company are never grouped with other portal listings
  if (!target.company) {
    if (skipIfSameStatus && target.applicationStatus === status) {
      return {
        result: {
          success: true as const,
          updatedCount: 0,
          title: target.title,
          company: target.company,
          applicationStatus: target.applicationStatus,
          appliedAt: target.appliedAt,
          rejectedAt: target.rejectedAt,
          expiredAt: target.expiredAt,
        },
        updatedIds: [target.id],
      };
    }

    const preserveApplied =
      status === "EXPIRED" && target.applicationStatus === "APPLIED";
    const effectiveStatus = preserveApplied ? "APPLIED" : status;
    const effectiveAppliedAt = preserveApplied ? target.appliedAt : dates.appliedAt;

    const updated = await transaction.job.updateMany({
      where: { id: target.id },
      data: {
        applicationStatus: effectiveStatus,
        appliedAt: effectiveAppliedAt,
        expiredAt: dates.expiredAt,
        rejectedAt: dates.rejectedAt,
      },
    });

    if (updated.count === 0) {
      return {
        result: {
          success: false as const,
          message: "No job offers were updated.",
        },
        updatedIds: [],
      };
    }

    return {
      result: {
        success: true as const,
        updatedCount: updated.count,
        title: target.title,
        company: target.company,
        applicationStatus: effectiveStatus,
        appliedAt: effectiveAppliedAt,
        rejectedAt: dates.rejectedAt,
        expiredAt: dates.expiredAt,
      },
      updatedIds: [target.id],
    };
  }

  const candidateJobs = await transaction.job.findMany({
    where: buildGroupCandidateWhere(target),
    select: {
      id: true,
      title: true,
      company: true,
      source: true,
      url: true,
      createdAt: true,
      applicationStatus: true,
      appliedAt: true,
      rejectedAt: true,
    },
  });

  const memberIds = resolveGroupMemberIds(candidateJobs, target);
  const memberIdSet = new Set(memberIds);
  const memberRows = candidateJobs.filter((job) => memberIdSet.has(job.id));
  const groupState = resolveGroupApplicationState(memberRows);

  if (skipIfSameStatus && groupState.applicationStatus === status) {
    return {
      result: {
        success: true as const,
        updatedCount: 0,
        title: target.title,
        company: target.company,
        applicationStatus: groupState.applicationStatus,
        appliedAt: groupState.appliedAt,
        rejectedAt: groupState.rejectedAt,
        expiredAt: target.expiredAt,
      },
      updatedIds: memberIds,
    };
  }

  // Preserve APPLIED history when expiring an applied group (matching scraper behavior)
  const preserveApplied =
    status === "EXPIRED" && groupState.applicationStatus === "APPLIED";
  const effectiveStatus: JobApplicationStatus = preserveApplied
    ? "APPLIED"
    : status;
  const effectiveAppliedAt = preserveApplied
    ? (groupState.appliedAt ?? new Date())
    : dates.appliedAt;

  const updated = await transaction.job.updateMany({
    where: { id: { in: memberIds } },
    data: {
      applicationStatus: effectiveStatus,
      appliedAt: effectiveAppliedAt,
      expiredAt: dates.expiredAt,
      rejectedAt: dates.rejectedAt,
    },
  });

  if (updated.count === 0) {
    return {
      result: {
        success: false as const,
        message: "No job offers were updated.",
      },
      updatedIds: [],
    };
  }

  return {
    result: {
      success: true as const,
      updatedCount: updated.count,
      title: target.title,
      company: target.company,
      applicationStatus: effectiveStatus,
      appliedAt: effectiveAppliedAt,
      rejectedAt: dates.rejectedAt,
      expiredAt: dates.expiredAt,
    },
    updatedIds: memberIds,
  };
}

export async function updateGroupedJobStatus(
  jobId: string,
  status: JobApplicationStatus,
  customAppliedAt?: string | Date | null,
  customStatusTimestamps?: CustomStatusTimestamps,
): Promise<GroupedJobStatusResult> {
  if (!jobId) {
    return { success: false, message: "Missing job ID." };
  }

  if (!VALID_STATUSES.includes(status)) {
    return { success: false, message: "Invalid application status." };
  }

  let appliedAt: Date | null = null;
  if (customAppliedAt !== undefined && customAppliedAt !== null) {
    if (status !== "APPLIED") {
      return {
        success: false,
        message: "Applied date can only be set when status is APPLIED.",
      };
    }
    const parsed = parseAppliedDateInput(customAppliedAt);
    if (!parsed.ok) {
      return { success: false, message: parsed.error };
    }
    appliedAt = parsed.date;
  } else if (status === "APPLIED") {
    appliedAt = new Date();
  }

  let expiredAt: Date | null = status === "EXPIRED" ? new Date() : null;
  if (customStatusTimestamps?.expiredAt !== undefined && customStatusTimestamps.expiredAt !== null) {
    if (status !== "EXPIRED") {
      return {
        success: false,
        message: "Expired timestamp can only be set when status is EXPIRED.",
      };
    }
    const parsedExpired = parseRestoreTimestamp(customStatusTimestamps.expiredAt, "Expired");
    if (!parsedExpired.ok) {
      return { success: false, message: parsedExpired.error };
    }
    expiredAt = parsedExpired.date;
  }

  let rejectedAt: Date | null = status === "REJECTED" ? new Date() : null;
  if (customStatusTimestamps?.rejectedAt !== undefined && customStatusTimestamps.rejectedAt !== null) {
    if (status !== "REJECTED") {
      return {
        success: false,
        message: "Rejected timestamp can only be set when status is REJECTED.",
      };
    }
    const parsedRejected = parseRestoreTimestamp(customStatusTimestamps.rejectedAt, "Rejected");
    if (!parsedRejected.ok) {
      return { success: false, message: parsedRejected.error };
    }
    rejectedAt = parsedRejected.date;
  }

  return prisma.$transaction(async (transaction): Promise<GroupedJobStatusResult> => {
    const { result } = await applyStatusInTransaction(transaction, jobId, status, {
      appliedAt,
      expiredAt,
      rejectedAt,
    });
    return result;
  });
}

export async function bulkUpdateGroupedJobStatus(
  jobIds: string[],
  status: JobApplicationStatus,
): Promise<BulkGroupedJobStatusResult> {
  const uniqueIds = Array.from(
    new Set(jobIds.map((id) => id.trim()).filter(Boolean)),
  );

  if (uniqueIds.length === 0) {
    return { success: false, message: "No job offers selected." };
  }

  if (uniqueIds.length > MAX_BULK_STATUS_JOB_IDS) {
    return {
      success: false,
      message: `Cannot update more than ${MAX_BULK_STATUS_JOB_IDS} offers at once.`,
    };
  }

  if (!VALID_STATUSES.includes(status)) {
    return { success: false, message: "Invalid application status." };
  }

  const now = new Date();
  const dates = {
    appliedAt: status === "APPLIED" ? now : null,
    expiredAt: status === "EXPIRED" ? now : null,
    rejectedAt: status === "REJECTED" ? now : null,
  };

  return prisma.$transaction(async (transaction): Promise<BulkGroupedJobStatusResult> => {
    const processedIds = new Set<string>();
    let totalUpdatedCount = 0;
    let updatedGroupCount = 0;
    let preservedAppliedCount = 0;

    for (const id of uniqueIds) {
      if (processedIds.has(id)) continue;
      const { result, updatedIds } = await applyStatusInTransaction(
        transaction,
        id,
        status,
        dates,
        true,
      );
      if (result.success) {
        totalUpdatedCount += result.updatedCount;
        if (result.updatedCount > 0) {
          if (result.applicationStatus === status) {
            updatedGroupCount += 1;
          } else if (status === "EXPIRED" && result.applicationStatus === "APPLIED") {
            preservedAppliedCount += 1;
          }
        }
        for (const memberId of updatedIds) {
          processedIds.add(memberId);
        }
      }
    }

    if (processedIds.size === 0) {
      return {
        success: false,
        message: "No matching job offers were updated.",
      };
    }

    return {
      success: true,
      updatedCount: totalUpdatedCount,
      updatedGroupCount,
      preservedAppliedCount,
    };
  });
}
