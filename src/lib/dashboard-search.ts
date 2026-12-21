import type { GroupedJob } from "@/lib/job-grouping";

export const MAX_DASHBOARD_SEARCH_LENGTH = 200;
export const MAX_DASHBOARD_FILTER_LENGTH = 100;

export type DashboardSortOption = "default" | "oldest" | "posted";

function sanitizeUrlParam(raw: string | undefined, maxLength: number): string {
  if (!raw) return "";
  // Iterate by Unicode code points so supplementary characters are never split,
  // and strip any pre-existing lone surrogates that would cause encodeURIComponent to throw.
  return Array.from(raw.trim())
    .filter((ch) => !/^[\uD800-\uDFFF]$/.test(ch))
    .slice(0, maxLength)
    .join("");
}

export function normalizeSearchQuery(raw?: string): string {
  return sanitizeUrlParam(raw, MAX_DASHBOARD_SEARCH_LENGTH);
}

export function normalizeFilterParam(raw?: string): string {
  return sanitizeUrlParam(raw, MAX_DASHBOARD_FILTER_LENGTH);
}

export function normalizeSortOption(raw?: string): DashboardSortOption {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "oldest" || normalized === "posted") {
    return normalized;
  }
  return "default";
}

export function normalizeSortForStatus(
  sort: DashboardSortOption,
  status: string,
): DashboardSortOption {
  if (sort === "posted" && status !== "applied" && status !== "rejected") {
    return "default";
  }
  return sort;
}

export function normalizeSalaryFilter(raw?: string): boolean {
  const normalized = raw?.trim().toLowerCase();
  return normalized === "disclosed" || normalized === "1" || normalized === "true";
}

export function buildDashboardUrl({
  category,
  status,
  page,
  q,
  pref,
  source,
  sort,
  salaryOnly,
}: {
  category?: string;
  status?: string;
  page?: number;
  q?: string;
  pref?: string;
  source?: string;
  sort?: DashboardSortOption;
  salaryOnly?: boolean;
}): string {
  const parts: string[] = [];
  if (category) parts.push(`category=${encodeURIComponent(category)}`);
  if (status && status !== "inbox") {
    parts.push(`status=${encodeURIComponent(status)}`);
  }
  const normalizedQuery = normalizeSearchQuery(q);
  if (normalizedQuery) {
    parts.push(`q=${encodeURIComponent(normalizedQuery)}`);
  }
  const normalizedPref = normalizeFilterParam(pref);
  if (normalizedPref) {
    parts.push(`pref=${encodeURIComponent(normalizedPref)}`);
  }
  const normalizedSource = normalizeFilterParam(source);
  if (normalizedSource) {
    parts.push(`source=${encodeURIComponent(normalizedSource)}`);
  }
  if (salaryOnly) {
    parts.push("salary=disclosed");
  }
  if (sort && sort !== "default") {
    parts.push(`sort=${encodeURIComponent(sort)}`);
  }
  if (page && page > 1) parts.push(`page=${page}`);
  return parts.length > 0 ? `/?${parts.join("&")}` : "/";
}

export function buildJobSearchWhere(query: string) {
  return [
    { title: { contains: query, mode: "insensitive" as const } },
    { company: { contains: query, mode: "insensitive" as const } },
    { source: { contains: query, mode: "insensitive" as const } },
    { description: { contains: query, mode: "insensitive" as const } },
  ];
}

export function filterGroupedJobs(
  jobs: GroupedJob[],
  {
    pref,
    source,
    salaryOnly = false,
  }: { pref?: string; source?: string; salaryOnly?: boolean },
): GroupedJob[] {
  const normalizedPref = normalizeFilterParam(pref);
  const normalizedSource = normalizeFilterParam(source).toLowerCase();

  if (!normalizedPref && !normalizedSource && !salaryOnly) {
    return jobs;
  }

  return jobs.filter((job) => {
    if (normalizedPref) {
      const hasPref =
        job.workPreferences.some((wp) => wp.id === normalizedPref) ||
        job.relatedVariants.some((variant) =>
          variant.workPreferences.some((wp) => wp.id === normalizedPref),
        );
      if (!hasPref) return false;
    }

    if (normalizedSource) {
      const hasSource =
        job.sources.some((s) => s.source.toLowerCase() === normalizedSource) ||
        job.relatedVariants.some((variant) =>
          variant.sources.some((s) => s.source.toLowerCase() === normalizedSource),
        );
      if (!hasSource) return false;
    }

    if (salaryOnly) {
      const hasSalary =
        Boolean(job.salary?.trim()) ||
        Boolean(job.analysis?.compensation?.trim()) ||
        job.relatedVariants.some((variant) => Boolean(variant.salary?.trim()));
      if (!hasSalary) return false;
    }

    return true;
  });
}

export function collectAvailableSources(
  jobs: GroupedJob[],
  currentSource?: string,
): string[] {
  const sourceMap = new Map<string, string>();
  for (const job of jobs) {
    for (const s of job.sources) {
      if (s.source && !sourceMap.has(s.source.toLowerCase())) {
        sourceMap.set(s.source.toLowerCase(), s.source);
      }
    }
    for (const variant of job.relatedVariants) {
      for (const s of variant.sources) {
        if (s.source && !sourceMap.has(s.source.toLowerCase())) {
          sourceMap.set(s.source.toLowerCase(), s.source);
        }
      }
    }
  }
  const normalizedCurrent = normalizeFilterParam(currentSource);
  if (normalizedCurrent && !sourceMap.has(normalizedCurrent.toLowerCase())) {
    sourceMap.set(normalizedCurrent.toLowerCase(), normalizedCurrent);
  }
  return Array.from(sourceMap.values()).sort((a, b) => a.localeCompare(b));
}

function getContextSortTimestamp(job: GroupedJob, status: string): number {
  if (status === "applied" && job.appliedAt) {
    return new Date(job.appliedAt).getTime();
  }
  if (status === "rejected" && job.rejectedAt) {
    return new Date(job.rejectedAt).getTime();
  }
  return new Date(job.createdAt).getTime();
}

export function sortGroupedJobs(
  jobs: GroupedJob[],
  { status, sort }: { status: string; sort: DashboardSortOption },
): GroupedJob[] {
  if (jobs.length <= 1) return jobs;

  return [...jobs].sort((a, b) => {
    if (sort === "posted") {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    }
    if (sort === "oldest") {
      return getContextSortTimestamp(a, status) - getContextSortTimestamp(b, status);
    }
    return getContextSortTimestamp(b, status) - getContextSortTimestamp(a, status);
  });
}
