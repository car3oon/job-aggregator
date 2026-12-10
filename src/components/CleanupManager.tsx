"use client";

import { useState, useTransition } from "react";
import { AlertCircle, CheckCircle2, Loader2, Trash2 } from "lucide-react";
import { runJobCleanup } from "@/app/actions/cleanup";
import {
  CLEANUP_DAY_OPTIONS,
  CLEANUP_DEFAULT_DAYS,
  type CleanupCountMatrix,
  type CleanupDayOption,
  type CleanupRule,
  type CleanupStatus,
} from "@/lib/job-cleanup";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STATUS_META: ReadonlyArray<{
  value: CleanupStatus;
  label: string;
  hint: string;
}> = [
  {
    value: "EXPIRED",
    label: "Expired",
    hint: "Offers already closed on the source portal.",
  },
  {
    value: "REJECTED",
    label: "Rejected",
    hint: "Offers you dismissed on the dashboard.",
  },
];

interface RuleState {
  enabled: boolean;
  olderThanDays: CleanupDayOption;
}

export function CleanupManager({
  initialMatrix,
}: {
  initialMatrix: CleanupCountMatrix;
}) {
  const [matrix, setMatrix] = useState<CleanupCountMatrix>(initialMatrix);
  const [ruleState, setRuleState] = useState<Record<CleanupStatus, RuleState>>({
    EXPIRED: { enabled: true, olderThanDays: CLEANUP_DEFAULT_DAYS.EXPIRED },
    REJECTED: { enabled: true, olderThanDays: CLEANUP_DEFAULT_DAYS.REJECTED },
  });
  const [confirming, setConfirming] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const byStatus: Record<CleanupStatus, number> = {
    EXPIRED: ruleState.EXPIRED.enabled
      ? matrix.EXPIRED[ruleState.EXPIRED.olderThanDays]
      : 0,
    REJECTED: ruleState.REJECTED.enabled
      ? matrix.REJECTED[ruleState.REJECTED.olderThanDays]
      : 0,
  };
  const total = byStatus.EXPIRED + byStatus.REJECTED;

  const activeRules: CleanupRule[] = STATUS_META.filter(
    (m) => ruleState[m.value].enabled,
  ).map((m) => ({
    status: m.value,
    olderThanDays: ruleState[m.value].olderThanDays,
  }));

  const handleToggleStatus = (status: CleanupStatus) => {
    setConfirming(false);
    setFeedback(null);
    setRuleState((prev) => ({
      ...prev,
      [status]: {
        ...prev[status],
        enabled: !prev[status].enabled,
      },
    }));
  };

  const handleDaysChange = (
    status: CleanupStatus,
    olderThanDays: CleanupDayOption
  ) => {
    setConfirming(false);
    setFeedback(null);
    setRuleState((prev) => ({
      ...prev,
      [status]: {
        ...prev[status],
        olderThanDays,
      },
    }));
  };

  const handleCleanup = () => {
    if (activeRules.length === 0 || total === 0) return;

    startTransition(async () => {
      const res = await runJobCleanup(activeRules);
      if (!res.ok) {
        setFeedback({ type: "error", message: res.error });
        setConfirming(false);
        return;
      }

      setMatrix(res.matrix);
      setConfirming(false);
      setFeedback({
        type: "success",
        message: `Deleted ${res.deletedCount} old job offer${res.deletedCount === 1 ? "" : "s"} (and any linked analyses/interview preps).`,
      });
    });
  };

  const breakdownParts = STATUS_META.filter(
    (meta) => ruleState[meta.value].enabled,
  ).map(
    (meta) =>
      `${byStatus[meta.value]} ${meta.label} (>${ruleState[meta.value].olderThanDays}d)`,
  );

  return (
    <div className="space-y-6">
      {/* Summary Banner */}
      <div className="rounded-lg border bg-muted/40 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">
            {total > 0 ? (
              <>
                <span className="font-semibold text-foreground">{total}</span>{" "}
                old job offer{total === 1 ? "" : "s"} ready to clean up
              </>
            ) : (
              "No job offers match the selected cleanup rules"
            )}
          </p>
          {breakdownParts.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {breakdownParts.join(" • ")}. Inbox, Saved, and Applied offers are
              preserved.
            </p>
          )}
        </div>
        <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground shrink-0 w-fit">
          {total} matching
        </span>
      </div>

      {/* Per-Status Rules */}
      <div className="space-y-3">
        <span className="text-sm font-medium block">
          Retention rules by status
        </span>
        <div className="grid grid-cols-1 gap-3">
          {STATUS_META.map((meta) => {
            const state = ruleState[meta.value];
            return (
              <div
                key={meta.value}
                className={cn(
                  "rounded-lg border p-3.5 transition-colors space-y-3",
                  state.enabled
                    ? "bg-card border-primary/40"
                    : "bg-muted/20 border-border"
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={state.enabled}
                      disabled={isPending}
                      onChange={() => handleToggleStatus(meta.value)}
                      className="mt-0.5 h-4 w-4 accent-primary"
                    />
                    <div className="min-w-0">
                      <span className="text-sm font-medium block">
                        {meta.label}
                      </span>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {meta.hint}
                      </p>
                    </div>
                  </label>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {byStatus[meta.value]} matching
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-7">
                  <span className="text-xs text-muted-foreground mr-1">
                    Older than:
                  </span>
                  {CLEANUP_DAY_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      disabled={isPending || !state.enabled}
                      onClick={() => handleDaysChange(meta.value, option)}
                      className={cn(
                        "px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50",
                        state.olderThanDays === option && state.enabled
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background hover:bg-accent text-foreground border-border"
                      )}
                    >
                      {option} days
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Feedback */}
      {feedback && (
        <div
          role="status"
          className={cn(
            "flex items-start gap-2 rounded-md border px-3 py-2.5 text-xs",
            feedback.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
              : "border-destructive/30 bg-destructive/10 text-destructive"
          )}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
        <p className="text-xs text-muted-foreground">
          Automated weekly cleanup removes Expired (&gt;
          {CLEANUP_DEFAULT_DAYS.EXPIRED}d) and Rejected (&gt;
          {CLEANUP_DEFAULT_DAYS.REJECTED}d) offers.
        </p>

        {!confirming ? (
          <Button
            type="button"
            variant="destructive"
            disabled={isPending || total === 0 || activeRules.length === 0}
            onClick={() => setConfirming(true)}
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4 mr-2" />
            )}
            Clean up {total} offer{total === 1 ? "" : "s"}
          </Button>
        ) : (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isPending}
              onClick={handleCleanup}
            >
              {isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4 mr-2" />
              )}
              Confirm delete ({total})
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
