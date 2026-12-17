"use client";

import { useState, useTransition } from "react";
import { Bookmark, CalendarOff, RotateCcw, X } from "lucide-react";
import type { GroupedJob } from "@/lib/job-grouping";
import {
  bulkUpdateGroupedJobStatus,
  type ApplicationStatus,
} from "@/app/actions/job";
import { JobCard } from "@/components/JobCard";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

export function BulkJobList({
  jobs,
  now,
  currentComparedCvHash,
  currentWorkPreferencesHash,
  descriptionHashes,
  currentStatus,
}: {
  jobs: GroupedJob[];
  now: number;
  currentComparedCvHash: string | null;
  currentWorkPreferencesHash: string | null;
  descriptionHashes: Record<string, string | null>;
  currentStatus: string;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isPending, startTransition] = useTransition();

  const visibleIdSet = new Set(jobs.map((job) => job.id));
  const activeSelectedIds = selectedIds.filter((id) => visibleIdSet.has(id));
  const activeSelectedSet = new Set(activeSelectedIds);
  const allSelected = jobs.length > 0 && activeSelectedIds.length === jobs.length;

  const toggleOne = (jobId: string) => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleIdSet.has(id));
      return next.includes(jobId)
        ? next.filter((id) => id !== jobId)
        : [...next, jobId];
    });
  };

  const toggleAll = () => {
    setSelectedIds(allSelected ? [] : jobs.map((job) => job.id));
  };

  const handleBulkStatus = (status: ApplicationStatus, label: string) => {
    if (activeSelectedIds.length === 0) return;
    const targetIds = activeSelectedIds;

    startTransition(async () => {
      const res = await bulkUpdateGroupedJobStatus(targetIds, status);
      if (res?.error) {
        toast.add({
          title: "Bulk update failed",
          description: res.error,
          type: "error",
        });
        return;
      }

      const movedCount = res?.updatedGroupCount ?? res?.updatedCount ?? targetIds.length;
      const preservedCount = res?.preservedAppliedCount ?? 0;
      let title: string;
      if (movedCount > 0 && preservedCount > 0) {
        title = `Moved ${movedCount} ${movedCount === 1 ? "offer" : "offers"} to ${label} (${preservedCount} Applied kept in Applied)`;
      } else if (movedCount === 0 && preservedCount > 0) {
        title = `Marked ${preservedCount} Applied ${preservedCount === 1 ? "offer" : "offers"} as expired on portal (kept in Applied)`;
      } else {
        title = `Moved ${movedCount} ${movedCount === 1 ? "offer" : "offers"} to ${label}`;
      }
      setSelectedIds([]);
      toast.add({
        title,
        type: "success",
      });
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={allSelected}
            disabled={isPending || jobs.length === 0}
            onChange={toggleAll}
            aria-label="Select all offers on this page"
            className="h-4 w-4 rounded border-border accent-primary cursor-pointer"
          />
          <span>
            {activeSelectedIds.length > 0
              ? `${activeSelectedIds.length} selected`
              : `Select all on page (${jobs.length})`}
          </span>
        </label>

        {activeSelectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {currentStatus !== "saved" && currentStatus !== "applied" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={() => handleBulkStatus("SAVED", "Saved")}
                className="h-7 px-2.5 text-xs cursor-pointer"
              >
                <Bookmark className="h-3 w-3 mr-1" />
                Save
              </Button>
            )}
            {currentStatus !== "rejected" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={() => handleBulkStatus("REJECTED", "Rejected")}
                className="h-7 px-2.5 text-xs hover:text-destructive hover:border-destructive/40 cursor-pointer"
              >
                <X className="h-3 w-3 mr-1" />
                Reject
              </Button>
            )}
            {currentStatus !== "expired" && currentStatus !== "applied" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={() => handleBulkStatus("EXPIRED", "Expired")}
                className="h-7 px-2.5 text-xs cursor-pointer"
              >
                <CalendarOff className="h-3 w-3 mr-1" />
                Expire
              </Button>
            )}
            {currentStatus !== "inbox" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={() => handleBulkStatus("INBOX", "Inbox")}
                className="h-7 px-2.5 text-xs cursor-pointer"
              >
                <RotateCcw className="h-3 w-3 mr-1" />
                Inbox
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isPending}
              onClick={() => setSelectedIds([])}
              className="h-7 px-2 text-xs text-muted-foreground cursor-pointer"
            >
              Clear
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4">
        {jobs.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            now={now}
            currentComparedCvHash={currentComparedCvHash}
            currentWorkPreferencesHash={currentWorkPreferencesHash}
            currentDescriptionHash={descriptionHashes[job.descriptionJobId ?? job.id] ?? null}
            currentAnalysisDescriptionHash={
              descriptionHashes[job.analysisJobId ?? job.descriptionJobId ?? job.id] ?? null
            }
            currentPrepDescriptionHash={
              descriptionHashes[job.prepJobId ?? job.descriptionJobId ?? job.id] ?? null
            }
            isSelected={activeSelectedSet.has(job.id)}
            onToggleSelect={toggleOne}
          />
        ))}
      </div>
    </div>
  );
}
