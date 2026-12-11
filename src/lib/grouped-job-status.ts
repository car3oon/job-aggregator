import { prisma } from "@/lib/prisma";
import { parseAppliedDateInput } from "@/lib/applied-date";
import {
  resolveGroupApplicationState,
  resolveGroupMemberIds,
  type JobApplicationStatus,
} from "@/lib/job-grouping";

export type GroupedJobStatusResult =
  | { success: false; message: string }
  | {
      success: true;
      updatedCount: number;
      title: string;
      company: string | null;
      applicationStatus: JobApplicationStatus;
      appliedAt: Date | null;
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

export async function updateGroupedJobStatus(
  jobId: string,
  status: JobApplicationStatus,
  customAppliedAt?: string | Date | null
): Promise<GroupedJobStatusResult> {
  if (!jobId) {
    return { success: false, message: "Missing job ID." };
  }

  const validStatuses: JobApplicationStatus[] = [
    "INBOX",
    "SAVED",
    "APPLIED",
    "REJECTED",
    "EXPIRED",
  ];
  if (!validStatuses.includes(status)) {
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
  const expiredAt = status === "EXPIRED" ? new Date() : null;
  const rejectedAt = status === "REJECTED" ? new Date() : null;

  return prisma.$transaction(async (transaction): Promise<GroupedJobStatusResult> => {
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
        applicationStatus: true,
        appliedAt: true,
      },
    });

    if (!target) {
      return {
        success: false as const,
        message: "The job offer could not be found.",
      };
    }

    // Offers without a company are never grouped with other portal listings
    if (!target.company) {
      const preserveApplied =
        status === "EXPIRED" && target.applicationStatus === "APPLIED";
      const effectiveStatus = preserveApplied ? "APPLIED" : status;
      const effectiveAppliedAt = preserveApplied ? target.appliedAt : appliedAt;

      const updated = await transaction.job.updateMany({
        where: { id: target.id },
        data: {
          applicationStatus: effectiveStatus,
          appliedAt: effectiveAppliedAt,
          expiredAt,
          rejectedAt,
        },
      });

      if (updated.count === 0) {
        return {
          success: false as const,
          message: "No job offers were updated.",
        };
      }

      return {
        success: true as const,
        updatedCount: updated.count,
        title: target.title,
        company: target.company,
        applicationStatus: effectiveStatus,
        appliedAt: effectiveAppliedAt,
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
      },
    });

    const memberIds = resolveGroupMemberIds(candidateJobs, target);
    const memberIdSet = new Set(memberIds);
    const memberRows = candidateJobs.filter((job) => memberIdSet.has(job.id));
    const groupState = resolveGroupApplicationState(memberRows);
    // Preserve APPLIED history when expiring an applied group (matching scraper behavior)
    const preserveApplied =
      status === "EXPIRED" && groupState.applicationStatus === "APPLIED";
    const effectiveStatus: JobApplicationStatus = preserveApplied
      ? "APPLIED"
      : status;
    const effectiveAppliedAt = preserveApplied
      ? (groupState.appliedAt ?? new Date())
      : appliedAt;

    const updated = await transaction.job.updateMany({
      where: { id: { in: memberIds } },
      data: {
        applicationStatus: effectiveStatus,
        appliedAt: effectiveAppliedAt,
        expiredAt,
        rejectedAt,
      },
    });

    if (updated.count === 0) {
      return {
        success: false as const,
        message: "No job offers were updated.",
      };
    }

    return {
      success: true as const,
      updatedCount: updated.count,
      title: target.title,
      company: target.company,
      applicationStatus: effectiveStatus,
      appliedAt: effectiveAppliedAt,
    };
  });
}
