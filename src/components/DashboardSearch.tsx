"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import {
  buildDashboardUrl,
  MAX_DASHBOARD_SEARCH_LENGTH,
  normalizeSearchQuery,
  type DashboardSortOption,
} from "@/lib/dashboard-search";
import { Input } from "@/components/ui/input";

export function DashboardSearch({
  initialQuery,
  currentCategory,
  currentStatus,
  currentPref,
  currentSource,
  currentSort,
  currentSalaryOnly = false,
}: {
  initialQuery: string;
  currentCategory?: string;
  currentStatus: string;
  currentPref?: string;
  currentSource?: string;
  currentSort?: DashboardSortOption;
  currentSalaryOnly?: boolean;
}) {
  const router = useRouter();
  const [prevInitialQuery, setPrevInitialQuery] = useState(initialQuery);
  const [value, setValue] = useState(initialQuery);
  const [isFocused, setIsFocused] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (prevInitialQuery !== initialQuery) {
    setPrevInitialQuery(initialQuery);
    // Sync external URL changes (e.g. browser back/forward or Clear link)
    // without clobbering in-progress typing while the input is focused.
    if (!isFocused || initialQuery === "") {
      setValue(initialQuery);
    }
  }

  useEffect(() => {
    const normalized = normalizeSearchQuery(value);
    if (normalized === initialQuery) return;

    timerRef.current = setTimeout(() => {
      router.replace(
        buildDashboardUrl({
          category: currentCategory,
          status: currentStatus,
          q: normalized,
          pref: currentPref,
          source: currentSource,
          sort: currentSort,
          salaryOnly: currentSalaryOnly,
        }),
        { scroll: false }
      );
    }, 500);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [value, initialQuery, currentCategory, currentStatus, currentPref, currentSource, currentSort, currentSalaryOnly, router]);

  const navigateNow = (nextQuery: string) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    router.push(
      buildDashboardUrl({
        category: currentCategory,
        status: currentStatus,
        q: nextQuery,
        pref: currentPref,
        source: currentSource,
        sort: currentSort,
        salaryOnly: currentSalaryOnly,
      })
    );
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    navigateNow(value);
  };

  const handleClear = () => {
    setValue("");
    navigateNow("");
  };

  return (
    <form
      onSubmit={handleSubmit}
      role="search"
      className="relative w-full sm:w-64 md:w-72 shrink-0"
    >
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        maxLength={MAX_DASHBOARD_SEARCH_LENGTH}
        placeholder="Search offers, companies..."
        aria-label="Search job offers"
        className="pl-8 pr-8 h-9 bg-card [&::-webkit-search-cancel-button]:hidden"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={handleClear}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </form>
  );
}
