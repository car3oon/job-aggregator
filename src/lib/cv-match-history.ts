import type { CvMatchResult } from "@/app/actions/cvMatchActions";

export const CV_MATCH_HISTORY_KEY = "job-aggregator:cv-match-history";
export const CV_MATCH_HISTORY_EVENT = "cv-match-history-change";
export const MAX_CV_MATCH_HISTORY = 10;
const EMPTY_HISTORY: CvMatchHistoryEntry[] = [];
let cachedRawHistory: string | null = null;
let cachedParsedHistory: CvMatchHistoryEntry[] = EMPTY_HISTORY;

export interface CvMatchHistoryEntry {
  id: string;
  createdAt: string;
  snippet: string;
  description: string;
  result: CvMatchResult;
}

/**
 * Extracts a short, single-line preview from a pasted job description.
 */
export function buildSnippet(description: string, maxLength = 80): string {
  const firstLine =
    description
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";

  if (firstLine.length <= maxLength) {
    return firstLine || "Untitled job description";
  }
  return `${firstLine.slice(0, maxLength - 1).trimEnd()}…`;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isValidRecommendedCv(
  value: unknown
): value is CvMatchResult["recommendedCv"] {
  if (value === null) return true;
  if (typeof value !== "object") return false;
  const cv = value as Record<string, unknown>;
  return (
    typeof cv.id === "string" &&
    typeof cv.label === "string" &&
    typeof cv.originalFilename === "string"
  );
}

function isValidEntry(value: unknown): value is CvMatchHistoryEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.id !== "string" ||
    typeof entry.createdAt !== "string" ||
    typeof entry.snippet !== "string" ||
    typeof entry.description !== "string" ||
    typeof entry.result !== "object" ||
    entry.result === null
  ) {
    return false;
  }
  const result = entry.result as Record<string, unknown>;
  return (
    typeof result.cvMatchReason === "string" &&
    isStringArray(result.cvMatchStrengths) &&
    isStringArray(result.cvMatchGaps) &&
    isValidRecommendedCv(result.recommendedCv)
  );
}

function getBrowserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readCvMatchHistory(
  storage?: Pick<Storage, "getItem"> | null
): CvMatchHistoryEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(CV_MATCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry).slice(0, MAX_CV_MATCH_HISTORY);
  } catch {
    return [];
  }
}

export function writeCvMatchHistory(
  entries: CvMatchHistoryEntry[],
  storage: Pick<Storage, "setItem"> | null | undefined = getBrowserStorage()
): CvMatchHistoryEntry[] {
  const bounded = entries.slice(0, MAX_CV_MATCH_HISTORY);
  if (!storage) {
    cachedParsedHistory = bounded;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(CV_MATCH_HISTORY_EVENT));
    }
    return bounded;
  }

  // Trim oldest entries if localStorage quota is exceeded by large descriptions.
  let candidate = bounded;
  while (candidate.length >= 0) {
    try {
      const serialized = JSON.stringify(candidate);
      storage.setItem(CV_MATCH_HISTORY_KEY, serialized);
      cachedRawHistory = serialized;
      cachedParsedHistory = candidate;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(CV_MATCH_HISTORY_EVENT));
      }
      return candidate;
    } catch {
      if (candidate.length === 0) return [];
      candidate = candidate.slice(0, candidate.length - 1);
    }
  }
  return [];
}

export function subscribeCvMatchHistory(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CV_MATCH_HISTORY_KEY) {
      onChange();
    }
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(CV_MATCH_HISTORY_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(CV_MATCH_HISTORY_EVENT, onChange);
  };
}

export function getCvMatchHistorySnapshot(): CvMatchHistoryEntry[] {
  const storage = getBrowserStorage();
  if (!storage) return cachedParsedHistory;
  try {
    const raw = storage.getItem(CV_MATCH_HISTORY_KEY);
    if (raw === cachedRawHistory) {
      return cachedParsedHistory;
    }
    cachedRawHistory = raw;
    cachedParsedHistory = readCvMatchHistory(storage);
    return cachedParsedHistory;
  } catch {
    return cachedParsedHistory;
  }
}

export function getServerCvMatchHistorySnapshot(): CvMatchHistoryEntry[] {
  return EMPTY_HISTORY;
}

export function addCvMatchHistoryEntry(
  entries: CvMatchHistoryEntry[],
  description: string,
  result: CvMatchResult,
  id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
  createdAt = new Date().toISOString()
): CvMatchHistoryEntry[] {
  const nextEntry: CvMatchHistoryEntry = {
    id,
    createdAt,
    snippet: buildSnippet(description),
    description,
    result,
  };
  return [nextEntry, ...entries].slice(0, MAX_CV_MATCH_HISTORY);
}

export function appendCvMatchHistoryEntry(
  description: string,
  result: CvMatchResult,
  id?: string,
  createdAt?: string
): CvMatchHistoryEntry[] {
  const current = getCvMatchHistorySnapshot();
  const next = addCvMatchHistoryEntry(current, description, result, id, createdAt);
  return writeCvMatchHistory(next);
}

export function removeCvMatchHistoryEntry(
  entries: CvMatchHistoryEntry[],
  id: string
): CvMatchHistoryEntry[] {
  return entries.filter((entry) => entry.id !== id);
}
