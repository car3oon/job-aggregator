"use client";

import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  History,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  TriangleAlert,
  Wifi,
  X,
} from "lucide-react";
import {
  matchCvToJobText,
  type CvMatchResult,
} from "@/app/actions/cvMatchActions";
import { MAX_JOB_DESCRIPTION_LENGTH } from "@/lib/job-source";
import {
  appendCvMatchHistoryEntry,
  getCvMatchHistorySnapshot,
  getServerCvMatchHistorySnapshot,
  removeCvMatchHistoryEntry,
  subscribeCvMatchHistory,
  writeCvMatchHistory,
  type CvMatchHistoryEntry,
} from "@/lib/cv-match-history";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

function formatHistoryTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Warsaw",
  }).format(date);
}

export function CvMatchForm({ cvCount }: { cvCount: number }) {
  const [isPending, startTransition] = useTransition();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [description, setDescription] = useState("");
  const [submittedDescription, setSubmittedDescription] = useState<string | null>(null);
  const [result, setResult] = useState<CvMatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const history = useSyncExternalStore(
    subscribeCvMatchHistory,
    getCvMatchHistorySnapshot,
    getServerCvMatchHistorySnapshot
  );
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);

  const isStale =
    result !== null &&
    submittedDescription !== null &&
    description.trim() !== submittedDescription;

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = description.trim();
    setError(null);
    setResult(null);
    setSubmittedDescription(null);
    setActiveHistoryId(null);

    startTransition(async () => {
      const response = await matchCvToJobText(description);
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setSubmittedDescription(trimmed);
      setResult(response.result);

      const persisted = appendCvMatchHistoryEntry(trimmed, response.result);
      setActiveHistoryId(persisted[0]?.id ?? null);
    });
  };

  const handleClear = () => {
    setDescription("");
    setSubmittedDescription(null);
    setResult(null);
    setError(null);
    setActiveHistoryId(null);
    textareaRef.current?.focus();
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleSelectHistory = (entry: CvMatchHistoryEntry) => {
    setDescription(entry.description);
    setSubmittedDescription(entry.description.trim());
    setResult(entry.result);
    setError(null);
    setActiveHistoryId(entry.id);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleRemoveHistory = (id: string) => {
    const next = removeCvMatchHistoryEntry(getCvMatchHistorySnapshot(), id);
    writeCvMatchHistory(next);
    if (activeHistoryId === id) {
      setActiveHistoryId(null);
    }
  };

  const handleClearHistory = () => {
    writeCvMatchHistory([]);
    setActiveHistoryId(null);
  };

  return (
    <div className="flex flex-col md:flex-row gap-6 items-start w-full">
      <aside className="w-full md:w-72 shrink-0 order-2 md:order-1">
        <div className="bg-card text-card-foreground rounded-xl border shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <History className="h-4 w-4 text-muted-foreground" />
              <h2>Recent Matches</h2>
            </div>
            {history.length > 0 && (
              <button
                type="button"
                onClick={handleClearHistory}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                title="Clear match history"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </button>
            )}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClear}
            disabled={isPending}
            className="w-full justify-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Match</span>
          </Button>

          {history.length === 0 ? (
            <p className="text-xs text-muted-foreground italic py-2">
              Your recent CV checks will appear here.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {history.map((entry) => {
                const isActive = entry.id === activeHistoryId;
                return (
                  <li key={entry.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => handleSelectHistory(entry)}
                      className={cn(
                        "w-full text-left rounded-lg border px-3 py-2.5 pr-8 transition-colors cursor-pointer space-y-1.5",
                        isActive
                          ? "border-primary/40 bg-primary/5"
                          : "border-border/60 hover:bg-accent/50"
                      )}
                    >
                      <p className="text-xs font-medium text-foreground line-clamp-2 leading-snug">
                        {entry.snippet}
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium truncate max-w-[140px]",
                            entry.result.recommendedCv
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                              : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          )}
                        >
                          {entry.result.recommendedCv
                            ? entry.result.recommendedCv.label
                            : "No match"}
                        </span>
                        <span className="text-[10px] text-muted-foreground shrink-0">
                          {formatHistoryTimestamp(entry.createdAt)}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveHistory(entry.id)}
                      aria-label={`Remove ${entry.snippet}`}
                      className="absolute top-2 right-2 rounded p-1 text-muted-foreground opacity-70 hover:opacity-100 hover:bg-muted transition-all cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      <div className="flex-1 w-full min-w-0 order-1 md:order-2 space-y-6">
        {cvCount === 0 && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
            <TriangleAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium">No CV versions uploaded yet</p>
              <p className="text-xs opacity-90">
                Upload at least one CV in{" "}
                <Link
                  href="/settings/cv-library"
                  className="underline font-medium hover:opacity-80"
                >
                  Settings → CV Library
                </Link>{" "}
                to compare job descriptions against your resumes.
              </p>
            </div>
          </div>
        )}

        <div className="bg-card text-card-foreground rounded-xl border shadow-sm p-6">
          <form onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="cv-match-description">Job Description *</Label>
              <Textarea
                ref={textareaRef}
                id="cv-match-description"
                required
                rows={12}
                maxLength={MAX_JOB_DESCRIPTION_LENGTH}
                className="min-h-[240px] resize-y"
                placeholder="Paste the job posting text here to find which of your CVs fits best..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={isPending || cvCount === 0}
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-muted-foreground">
                Comparing against {cvCount}{" "}
                {cvCount === 1 ? "saved CV" : "saved CVs"}
              </span>

              <div className="flex items-center gap-2">
                {(description.length > 0 || result !== null) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleClear}
                    disabled={isPending}
                    className="gap-1.5"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Clear</span>
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={
                    isPending || cvCount === 0 || description.trim().length === 0
                  }
                  className="gap-2"
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Matching...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      <span>Find Best CV</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          </form>
        </div>

        {result && (
          <div
            role="status"
            aria-live="polite"
            className="bg-card text-card-foreground rounded-xl border shadow-sm p-6 space-y-5 animate-in fade-in duration-300"
          >
            {isStale && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Description changed — click Find Best CV to refresh this match
                </span>
              </div>
            )}

            {result.recommendedCv ? (
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-border/60">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Best Matching CV
                  </p>
                  <div className="flex items-center gap-2">
                    <FileCheck2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <h2 className="text-xl font-bold tracking-tight">
                      {result.recommendedCv.label}
                    </h2>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {result.recommendedCv.originalFilename}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Recommended</span>
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
                <TriangleAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">No clear CV match found</p>
                  <p className="text-xs opacity-90">
                    None of your saved CVs stands out as a strong match for this
                    description.
                  </p>
                </div>
              </div>
            )}

            {(result.workMode || result.location) && (
              <div className="flex flex-wrap items-center gap-2">
                {result.workMode && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border bg-secondary/50 px-2.5 py-1 text-xs font-medium text-secondary-foreground">
                    <Wifi className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{result.workMode}</span>
                  </span>
                )}
                {result.location && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border bg-secondary/50 px-2.5 py-1 text-xs font-medium text-secondary-foreground">
                    <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{result.location}</span>
                  </span>
                )}
              </div>
            )}

            {result.workPreferenceDiff && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                <TriangleAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">Work Mode / Preferences: </span>
                  <span>{result.workPreferenceDiff}</span>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Reasoning
              </h3>
              <p className="text-sm text-foreground/90 leading-relaxed">
                {result.cvMatchReason}
              </p>
            </div>

            {result.recommendedCv && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                <div className="space-y-2 rounded-lg border bg-emerald-500/5 border-emerald-500/20 p-4">
                  <h3 className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">
                    Strengths
                  </h3>
                  {result.cvMatchStrengths.length > 0 ? (
                    <ul className="list-disc list-inside space-y-1">
                      {result.cvMatchStrengths.map((item, idx) => (
                        <li
                          key={idx}
                          className="text-xs text-foreground/85 leading-relaxed"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">
                      No specific strengths highlighted.
                    </p>
                  )}
                </div>

                <div className="space-y-2 rounded-lg border bg-amber-500/5 border-amber-500/20 p-4">
                  <h3 className="text-xs font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider">
                    Gaps
                  </h3>
                  {result.cvMatchGaps.length > 0 ? (
                    <ul className="list-disc list-inside space-y-1">
                      {result.cvMatchGaps.map((item, idx) => (
                        <li
                          key={idx}
                          className="text-xs text-foreground/85 leading-relaxed"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">
                      No critical skill gaps identified.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
