export const MAX_JOB_SALARY_LENGTH = 200;

const UNDISCLOSED_SALARY_RE =
  /^(?:undisclosed(?:\s+salary)?|not\s+disclosed|salary\s+undisclosed|negotiable|do\s+uzgodnienia|n\/?a|-+)$/i;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asPositiveNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === "string") {
    const compact = value.trim().replace(/\s+/g, "").replace(",", ".");
    if (!/^\d+(?:\.\d+)?$/.test(compact)) return null;
    const parsed = Number(compact);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function firstPositiveNumber(
  obj: Record<string, unknown>,
  keys: string[],
): number | null {
  for (const key of keys) {
    const num = asPositiveNumber(obj[key]);
    if (num !== null) return num;
  }
  return null;
}

function normalizeCurrency(rawCurrency?: string | null): string {
  const clean = asText(rawCurrency);
  if (!clean) return "";
  const lower = clean.toLowerCase();
  if (lower === "zł" || lower === "zl") return "zł";
  return clean.toUpperCase();
}

function formatAmount(amount: number): string {
  const rounded = Number.isInteger(amount)
    ? amount
    : Math.round(amount * 100) / 100;
  const [intPart, decPart] = String(rounded).split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return decPart ? `${grouped}.${decPart}` : grouped;
}

function normalizePeriod(rawPeriod?: string | null): string {
  const clean = asText(rawPeriod).toLowerCase();
  if (!clean) return "";
  if (/^(?:month|monthly|mth\.?|mo\.?|mies\.?|miesiąc|miesiecznie|per\s+month)$/.test(clean)) {
    return "/ mo";
  }
  if (/^(?:hour|hourly|hr\.?|h|godz\.?|godzina|godzinowo|per\s+hour)$/.test(clean)) {
    return "/ h";
  }
  if (/^(?:year|yearly|annual|annually|yr\.?|rok|rocznie|per\s+year)$/.test(clean)) {
    return "/ yr";
  }
  if (/^(?:day|daily|dzień|dzien|md|per\s+day)$/.test(clean)) {
    return "/ day";
  }
  return `/ ${clean}`;
}

function normalizeContractType(rawType?: string | null): string {
  const clean = asText(rawType);
  if (!clean) return "";
  const lower = clean.toLowerCase();
  if (lower === "b2b") return "B2B";
  if (lower === "permanent" || lower === "uop" || lower === "employment") {
    return "UoP";
  }
  if (lower === "mandate_contract" || lower === "uz") return "UZ";
  if (lower === "specific_task_contract" || lower === "uod") return "UoD";
  return clean;
}

export function normalizeSalaryText(raw?: unknown): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed || UNDISCLOSED_SALARY_RE.test(collapsed)) {
    return null;
  }
  return Array.from(collapsed).slice(0, MAX_JOB_SALARY_LENGTH).join("");
}

export function formatStructuredSalary(input: {
  from?: number | null;
  to?: number | null;
  currency?: string | null;
  period?: string | null;
  type?: string | null;
}): string | null {
  const from = asPositiveNumber(input.from);
  const to = asPositiveNumber(input.to);
  if (from === null && to === null) return null;

  let range: string;
  if (from !== null && to !== null) {
    range = from === to ? formatAmount(from) : `${formatAmount(from)}–${formatAmount(to)}`;
  } else if (from !== null) {
    range = `${formatAmount(from)}+`;
  } else {
    range = `up to ${formatAmount(to!)}`;
  }

  const currency = normalizeCurrency(input.currency);
  const period = normalizePeriod(input.period);
  const contractType = normalizeContractType(input.type);

  const base = [range, currency, period].filter(Boolean).join(" ");
  const full = contractType ? `${base} (${contractType})` : base;
  return normalizeSalaryText(full);
}

export function extractNoFluffSalary(
  salaryRaw: unknown,
  postingRaw?: Record<string, unknown>,
): string | null {
  const s = record(salaryRaw);
  const baseCurrency = asText(s.currency);
  const basePeriod = asText(s.period);

  const direct = formatStructuredSalary({
    from: firstPositiveNumber(s, ["from", "min", "salaryFrom"]),
    to: firstPositiveNumber(s, ["to", "max", "salaryTo"]),
    currency: baseCurrency,
    period: basePeriod,
    type: asText(s.type),
  });
  if (direct) return direct;

  // Support NoFluffJobs multi-rate shapes (`salary.rates[]` or `salary.types{}`)
  if (Array.isArray(s.rates)) {
    const formatted: string[] = [];
    for (const rateRaw of s.rates) {
      const rate = record(rateRaw);
      const rangeArr = Array.isArray(rate.range) ? rate.range : [];
      const str = formatStructuredSalary({
        from: asPositiveNumber(rate.from) ?? asPositiveNumber(rangeArr[0]),
        to: asPositiveNumber(rate.to) ?? asPositiveNumber(rangeArr[1]),
        currency: asText(rate.currency) || baseCurrency,
        period: asText(rate.period) || basePeriod,
        type: asText(rate.type),
      });
      if (str && !formatted.includes(str)) formatted.push(str);
      if (formatted.length >= 2) break;
    }
    if (formatted.length > 0) {
      return normalizeSalaryText(formatted.join(" | "));
    }
  }

  const typesObj = record(s.types);
  const typeKeys = Object.keys(typesObj);
  if (typeKeys.length > 0) {
    const formatted: string[] = [];
    for (const typeKey of typeKeys) {
      const item = record(typesObj[typeKey]);
      const str = formatStructuredSalary({
        from: firstPositiveNumber(item, ["from", "min"]),
        to: firstPositiveNumber(item, ["to", "max"]),
        currency: asText(item.currency) || baseCurrency,
        period: asText(item.period) || basePeriod,
        type: asText(item.type) || typeKey,
      });
      if (str && !formatted.includes(str)) formatted.push(str);
      if (formatted.length >= 2) break;
    }
    if (formatted.length > 0) {
      return normalizeSalaryText(formatted.join(" | "));
    }
  }

  if (postingRaw) {
    const fromPosting = formatStructuredSalary({
      from: firstPositiveNumber(postingRaw, ["salaryFrom", "minSalary"]),
      to: firstPositiveNumber(postingRaw, ["salaryTo", "maxSalary"]),
      currency: asText(postingRaw.salaryCurrency) || asText(postingRaw.currency),
      period: asText(postingRaw.salaryPeriod) || asText(postingRaw.period),
      type: asText(postingRaw.contractType),
    });
    if (fromPosting) return fromPosting;
  }

  return null;
}

export function extractJustJoinSalary(offer: Record<string, unknown>): string | null {
  const rawEmploymentTypes =
    offer.employmentTypes ?? offer.employmenttypes ?? offer.employment_types;
  const employmentTypes = Array.isArray(rawEmploymentTypes)
    ? rawEmploymentTypes
    : [];
  const formatted: string[] = [];

  for (const item of employmentTypes) {
    const entry = record(item);
    const nested = record(entry.salary);
    const sourceObj = Object.keys(nested).length > 0 ? nested : entry;

    const from = firstPositiveNumber(sourceObj, [
      "from",
      "min",
      "fromPln",
      "frompln",
      "from_pln",
    ]);
    const to = firstPositiveNumber(sourceObj, [
      "to",
      "max",
      "toPln",
      "topln",
      "to_pln",
    ]);
    const hasPlnFallback =
      sourceObj.fromPln !== undefined ||
      sourceObj.toPln !== undefined ||
      sourceObj.frompln !== undefined ||
      sourceObj.topln !== undefined ||
      sourceObj.from_pln !== undefined ||
      sourceObj.to_pln !== undefined;

    const str = formatStructuredSalary({
      from,
      to,
      currency: asText(sourceObj.currency) || (hasPlnFallback ? "PLN" : ""),
      period: asText(sourceObj.unit) || asText(sourceObj.period) || "month",
      type: asText(entry.type) || asText(sourceObj.type),
    });
    if (str && !formatted.includes(str)) {
      formatted.push(str);
    }
    if (formatted.length >= 2) break;
  }

  if (formatted.length > 0) {
    return normalizeSalaryText(formatted.join(" | "));
  }

  if (typeof offer.salary === "string") {
    return normalizeSalaryText(offer.salary);
  }

  const salaryObj = record(offer.salary);
  return formatStructuredSalary({
    from: firstPositiveNumber(salaryObj, ["from", "min"]),
    to: firstPositiveNumber(salaryObj, ["to", "max"]),
    currency: asText(salaryObj.currency),
    period: asText(salaryObj.unit) || asText(salaryObj.period),
    type: asText(salaryObj.type),
  });
}

interface ExtractedSalary {
  text: string;
  hasBothBounds: boolean;
}

function extractSalaryEntry(
  rawSalary: unknown,
  fallbackType?: string,
  fallbackCurrency?: string,
): ExtractedSalary | null {
  if (typeof rawSalary === "string") {
    const normalized = normalizeSalaryText(rawSalary);
    return normalized ? { text: normalized, hasBothBounds: true } : null;
  }
  const s = record(rawSalary);
  const display = normalizeSalaryText(s.displayText ?? s.text ?? s.label);
  if (display) return { text: display, hasBothBounds: true };

  const from = firstPositiveNumber(s, [
    "from",
    "min",
    "fromValue",
    "minValue",
    "salaryFrom",
    "fromAmount",
    "minAmount",
    "lower",
    "low",
  ]);
  const to = firstPositiveNumber(s, [
    "to",
    "max",
    "toValue",
    "maxValue",
    "salaryTo",
    "toAmount",
    "maxAmount",
    "upper",
    "high",
  ]);

  const timeUnit = record(s.timeUnit);
  const kind = record(s.salaryKind);
  const currencyObj = record(s.currency);
  const formatted = formatStructuredSalary({
    from,
    to,
    currency:
      asText(s.currency) ||
      asText(s.currencySymbol) ||
      asText(currencyObj.symbol) ||
      asText(currencyObj.code) ||
      fallbackCurrency,
    period:
      asText(s.period) ||
      asText(s.unit) ||
      asText(s.timeUnit) ||
      asText(timeUnit.shortForm) ||
      asText(timeUnit.name),
    type:
      asText(s.type) ||
      asText(s.kind) ||
      asText(s.contractType) ||
      asText(kind.name) ||
      fallbackType,
  });

  if (!formatted) return null;
  return { text: formatted, hasBothBounds: from !== null && to !== null };
}

export interface TheProtocolSalaryResult {
  salary: string | null;
  hasBothBounds: boolean;
}

export function extractTheProtocolSalaryDetails(offer: {
  salary?: unknown;
  typesOfContracts?: Array<{
    salary?: unknown;
    name?: unknown;
    type?: unknown;
    contractType?: unknown;
    contract?: unknown;
  }>;
}): TheProtocolSalaryResult {
  const topSalary = record(offer.salary);
  const topCurrencyObj = record(topSalary.currency);
  const fallbackCurrency =
    asText(topSalary.currency) ||
    asText(topSalary.currencySymbol) ||
    asText(topCurrencyObj.symbol) ||
    asText(topCurrencyObj.code) ||
    undefined;

  const contractEntries: ExtractedSalary[] = [];
  if (Array.isArray(offer.typesOfContracts)) {
    for (const contract of offer.typesOfContracts) {
      const entry = record(contract);
      const contractObj = record(entry.contract);
      const typeLabel =
        asText(entry.name) ||
        asText(entry.contractType) ||
        asText(entry.type) ||
        asText(contractObj.name) ||
        asText(contractObj.shortName);
      const parsed = extractSalaryEntry(entry.salary, typeLabel, fallbackCurrency);
      if (parsed && !contractEntries.some((item) => item.text === parsed.text)) {
        contractEntries.push(parsed);
      }
      if (contractEntries.length >= 2) break;
    }
  }

  const direct = extractSalaryEntry(offer.salary);

  // Prefer contract-level entries (which retain contract type and full min-max ranges)
  // over a partial top-level summary when both are present.
  if (contractEntries.length > 0) {
    const hasContractRange = contractEntries.some((c) => c.hasBothBounds);
    if (hasContractRange || !direct || !direct.hasBothBounds) {
      return {
        salary: normalizeSalaryText(contractEntries.map((c) => c.text).join(" | ")),
        hasBothBounds: hasContractRange,
      };
    }
  }

  return direct
    ? { salary: direct.text, hasBothBounds: direct.hasBothBounds }
    : { salary: null, hasBothBounds: false };
}

export function extractTheProtocolSalary(offer: {
  salary?: unknown;
  typesOfContracts?: Array<{
    salary?: unknown;
    name?: unknown;
    type?: unknown;
    contractType?: unknown;
    contract?: unknown;
  }>;
}): string | null {
  return extractTheProtocolSalaryDetails(offer).salary;
}

const DOM_SALARY_RE =
  /^(\d[\d\s,.]*?)(?:\s*[-–—]\s*(\d[\d\s,.]*?))?\s*(PLN|EUR|USD|GBP|CHF|zł|zl)(?:\s*\/\s*([a-zA-Z.]+))?$/i;

function parseDomSalaryCandidate(candidate: string): string | null {
  const clean = candidate.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  if (!clean || UNDISCLOSED_SALARY_RE.test(clean)) return null;

  const match = DOM_SALARY_RE.exec(clean);
  if (!match) return null;

  const from = asPositiveNumber(match[1]);
  const to = match[2] ? asPositiveNumber(match[2]) : from;
  if (from === null && to === null) return null;

  return formatStructuredSalary({
    from,
    to,
    currency: match[3],
    period: match[4],
  });
}

export function extractSalaryFromDomLines(lines: string[]): string | null {
  const normalizedLines = lines
    .map((line) => line.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  for (let i = 0; i < normalizedLines.length; i++) {
    const current = normalizedLines[i];
    if (UNDISCLOSED_SALARY_RE.test(current)) continue;

    // Portals like JustJoinIT split the numeric range and currency/period across adjacent lines.
    const next = normalizedLines[i + 1];
    if (next && /^\d[\d\s,.]*(?:\s*[-–—]\s*\d[\d\s,.]*)?$/.test(current)) {
      const combined = parseDomSalaryCandidate(`${current} ${next}`);
      if (combined) return combined;
    }

    const single = parseDomSalaryCandidate(current);
    if (single) return single;

    if (/\d[\d\s,.]*\s*(?:PLN|EUR|USD|GBP|CHF|zł)/i.test(current)) {
      const normalized = normalizeSalaryText(current);
      if (normalized) return normalized;
    }
  }

  return null;
}
