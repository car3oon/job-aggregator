import { prisma } from "@/lib/prisma";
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

export async function updateGroupedJobStatus(
  jobId: string,
  status: JobApplicationStatus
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

  const appliedAt = status === "APPLIED" ? new Date() : null;
  const expiredAt = status === "EXPIRED" ? new Date() : null;
  const rejectedAt = status === "REJECTED" ? new Date() : null;

  return prisma.$transaction(async (transaction): Promise<GroupedJobStatusResult> => {
    if (typeof transaction.job.findUnique === "function") {
      const target = await transaction.job.findUnique({
        where: { id: jobId },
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
    }

    const allJobs = await transaction.job.findMany({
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
    const target = allJobs.find((job) => job.id === jobId);

    if (!target) {
      return {
        success: false as const,
        message: "The job offer could not be found.",
      };
    }

    const memberIds = resolveGroupMemberIds(allJobs, target);
    const memberIdSet = new Set(memberIds);
    const memberRows = allJobs.filter((job) => memberIdSet.has(job.id));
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
