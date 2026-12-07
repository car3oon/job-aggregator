export const MAX_DASHBOARD_SEARCH_LENGTH = 200;

export function normalizeSearchQuery(raw?: string): string {
  if (!raw) return "";
  // Iterate by Unicode code points so supplementary characters are never split,
  // and strip any pre-existing lone surrogates that would cause encodeURIComponent to throw.
  return Array.from(raw.trim())
    .filter((ch) => !/^[\uD800-\uDFFF]$/.test(ch))
    .slice(0, MAX_DASHBOARD_SEARCH_LENGTH)
    .join("");
}

export function buildDashboardUrl({
  category,
  status,
  page,
  q,
}: {
  category?: string;
  status?: string;
  page?: number;
  q?: string;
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
