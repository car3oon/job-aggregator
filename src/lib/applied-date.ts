export const APPLIED_DATE_TIME_ZONE = "Europe/Warsaw";

const DATE_INPUT_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MIN_APPLIED_YEAR = 2000;

/**
 * Formats an appliedAt timestamp as a short calendar label in Warsaw time (e.g. "11 Dec").
 */
export function formatAppliedDateLabel(
  value: Date | string | null | undefined
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: APPLIED_DATE_TIME_ZONE,
  }).format(date);
}

/**
 * Converts a timestamp (defaulting to now) into a YYYY-MM-DD string in Warsaw time
 * for use in HTML `<input type="date">`.
 */
export function toAppliedDateInputValue(
  value: Date | string | null | undefined,
  nowMs: number = Date.now()
): string {
  const candidate = value ? new Date(value) : new Date(nowMs);
  const safeDate = Number.isNaN(candidate.getTime())
    ? new Date(nowMs)
    : candidate;

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APPLIED_DATE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(safeDate);
}

/**
 * Parses a YYYY-MM-DD string (or Date) into a noon-UTC Date instant so calendar dates
 * remain invariant across Warsaw and international timezones without midnight drift.
 */
export function parseAppliedDateInput(
  raw: string | Date,
  nowMs: number = Date.now()
): { ok: true; date: Date } | { ok: false; error: string } {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      return { ok: false, error: "Invalid applied date." };
    }
    const inputStr = toAppliedDateInputValue(raw, nowMs);
    return parseAppliedDateInput(inputStr, nowMs);
  }

  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!DATE_INPUT_REGEX.test(trimmed)) {
    return { ok: false, error: "Please enter a valid date (YYYY-MM-DD)." };
  }

  const [year, month, day] = trimmed.split("-").map(Number);
  if (year < MIN_APPLIED_YEAR) {
    return {
      ok: false,
      error: `Applied date must be in year ${MIN_APPLIED_YEAR} or later.`,
    };
  }

  const utcNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    utcNoon.getUTCFullYear() !== year ||
    utcNoon.getUTCMonth() !== month - 1 ||
    utcNoon.getUTCDate() !== day
  ) {
    return { ok: false, error: "Please enter a valid calendar date." };
  }

  const todayStr = toAppliedDateInputValue(null, nowMs);
  if (trimmed > todayStr) {
    return { ok: false, error: "Applied date cannot be in the future." };
  }

  return { ok: true, date: utcNoon };
}
