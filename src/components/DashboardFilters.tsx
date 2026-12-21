"use client";

import { useRouter } from "next/navigation";
import { ArrowUpDown, Banknote, Globe, MapPin, X } from "lucide-react";
import {
  buildDashboardUrl,
  type DashboardSortOption,
} from "@/lib/dashboard-search";
import { Button } from "@/components/ui/button";

export interface WorkPreferenceOption {
  id: string;
  name: string;
}

export function DashboardFilters({
  workPreferences,
  sources,
  currentCategory,
  currentStatus,
  currentQuery,
  currentPref,
  currentSource,
  currentSort,
  currentSalaryOnly = false,
}: {
  workPreferences: WorkPreferenceOption[];
  sources: string[];
  currentCategory?: string;
  currentStatus: string;
  currentQuery: string;
  currentPref: string;
  currentSource: string;
  currentSort: DashboardSortOption;
  currentSalaryOnly?: boolean;
}) {
  const router = useRouter();

  const navigateWith = (overrides: {
    pref?: string;
    source?: string;
    sort?: DashboardSortOption;
    salaryOnly?: boolean;
  }) => {
    router.push(
      buildDashboardUrl({
        category: currentCategory,
        status: currentStatus,
        q: currentQuery,
        pref: overrides.pref ?? currentPref,
        source: overrides.source ?? currentSource,
        sort: overrides.sort ?? currentSort,
        salaryOnly: overrides.salaryOnly ?? currentSalaryOnly,
      }),
    );
  };

  const hasActiveFilters = Boolean(currentPref || currentSource || currentSalaryOnly);
  const axisLabel =
    currentStatus === "applied"
      ? "Applied date"
      : currentStatus === "rejected"
        ? "Rejected date"
        : "Posted date";
  const showsPostedOverride =
    currentStatus === "applied" || currentStatus === "rejected";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {workPreferences.length > 0 && (
        <div className="relative flex items-center">
          <MapPin className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <select
            aria-label="Filter by work preference"
            value={currentPref}
            onChange={(e) => navigateWith({ pref: e.target.value })}
            className="h-8 rounded-lg border border-border bg-card pl-8 pr-7 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-accent/40 focus:outline-none focus:ring-2 focus:ring-ring/50 cursor-pointer"
          >
            <option value="">All work modes</option>
            {workPreferences.map((wp) => (
              <option key={wp.id} value={wp.id}>
                {wp.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="relative flex items-center">
        <Globe className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <select
          aria-label="Filter by source portal"
          value={currentSource}
          onChange={(e) => navigateWith({ source: e.target.value })}
          className="h-8 rounded-lg border border-border bg-card pl-8 pr-7 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-accent/40 focus:outline-none focus:ring-2 focus:ring-ring/50 cursor-pointer"
        >
          <option value="">All sources</option>
          {sources.map((src) => (
            <option key={src} value={src}>
              {src}
            </option>
          ))}
        </select>
      </div>

      <div className="relative flex items-center">
        <ArrowUpDown className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <select
          aria-label="Sort offers"
          value={currentSort}
          onChange={(e) =>
            navigateWith({ sort: e.target.value as DashboardSortOption })
          }
          className="h-8 rounded-lg border border-border bg-card pl-8 pr-7 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-accent/40 focus:outline-none focus:ring-2 focus:ring-ring/50 cursor-pointer"
        >
          <option value="default">Sort: {axisLabel} (Newest)</option>
          <option value="oldest">Sort: {axisLabel} (Oldest)</option>
          {showsPostedOverride && (
            <option value="posted">Sort: Posted date (Newest)</option>
          )}
        </select>
      </div>

      <Button
        type="button"
        variant={currentSalaryOnly ? "default" : "outline"}
        size="sm"
        aria-pressed={currentSalaryOnly}
        onClick={() => navigateWith({ salaryOnly: !currentSalaryOnly })}
        className="h-8 px-2.5 text-xs font-medium cursor-pointer"
      >
        <Banknote className="h-3.5 w-3.5 mr-1.5" />
        With salary
      </Button>

      {hasActiveFilters && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => navigateWith({ pref: "", source: "", salaryOnly: false })}
          className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <X className="h-3.5 w-3.5 mr-1" />
          Clear filters
        </Button>
      )}
    </div>
  );
}
