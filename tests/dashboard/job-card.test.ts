import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { GroupedJob, JobAnalysisSummary } from "../../src/lib/job-grouping.ts";
import { loadSource } from "../helpers.ts";

const require = createRequire(import.meta.url);
const { createElement } = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
const { load } = require("cheerio") as typeof import("cheerio");

const mockJobActions = {
  updateGroupedJobStatus: async () => ({ success: true }),
};
const appliedDateLib = loadSource<typeof import("../../src/lib/applied-date.ts")>(
  "src/lib/applied-date.ts",
  {}
);
const mockAnalysisActions = {
  analyzeJob: async () => ({ ok: false, error: "mock" }),
};
const mockPrepActions = {
  generateInterviewPrep: async () => ({ ok: false, error: "mock" }),
};
const baseModules = {
  react: {
    useState: (initial: unknown) => [typeof initial === "boolean" ? true : initial, () => {}],
    useTransition: () => [false, (fn: () => void) => fn()],
  },
  "@/app/actions/job": mockJobActions,
  "@/lib/applied-date": appliedDateLib,
  "@/app/actions/jobAnalysisActions": mockAnalysisActions,
  "@/app/actions/interviewPrepActions": mockPrepActions,
  "@/components/ui/toast": { toast: { add: () => "" } },
  "@/lib/utils": {
    cn: (...args: unknown[]) =>
      args
        .flat()
        .filter((x): x is string => typeof x === "string" && x.length > 0)
        .join(" "),
  },
  "react/jsx-runtime": require("react/jsx-runtime"),
  "lucide-react": require("lucide-react"),
};

const baseJob = {
  hasDescription: false as const,
  analysis: null,
  interviewPrep: null,
};

function findElementByTitle(
  node: unknown,
  title: string
): { props: { onClick?: () => void } } | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByTitle(child, title);
      if (found) return found;
    }
    return null;
  }
  const el = node as { props?: { title?: string; children?: unknown; onClick?: () => void } };
  if (el.props?.title === title) return el as { props: { onClick?: () => void } };
  return el.props?.children ? findElementByTitle(el.props.children, title) : null;
}

function renderJobCardWithOpenAnalysis(props: {
  job: GroupedJob;
  now: number;
  currentComparedCvHash: string | null;
  currentDescriptionHash: string | null;
  currentWorkPreferencesHash?: string | null;
}) {
  const states: unknown[] = [];
  let stateIndex = 0;
  const { JobCard } = loadSource<{
    JobCard: (p: typeof props) => ReturnType<typeof createElement>;
  }>("src/components/JobCard.tsx", {
    ...baseModules,
    react: {
      useState: (initial: unknown) => {
        const idx = stateIndex++;
        if (!(idx in states)) states[idx] = initial;
        return [
          states[idx],
          (next: unknown) => {
            states[idx] =
              typeof next === "function"
                ? (next as (prev: unknown) => unknown)(states[idx])
                : next;
          },
        ];
      },
      useTransition: () => [false, (fn: () => void) => fn()],
    },
  });

  stateIndex = 0;
  const initialTree = JobCard(props);
  const toggleBtn = findElementByTitle(initialTree, "Show AI Analysis");
  toggleBtn?.props.onClick?.();

  stateIndex = 0;
  return load(renderToStaticMarkup(createElement(JobCard, props)));
}

test("job cards render identical dates and New badges across time zones and hydration delays", () => {
  const originalZone = process.env.TZ;
  const now = Date.parse("2026-10-23T00:59:59Z");
  let clock = now;
  class RenderDate extends Date {
    static now() { return clock; }
  }
  const { JobCard } = loadSource<{ JobCard: (props: { job: GroupedJob; now: number; currentComparedCvHash: string | null; currentDescriptionHash: string | null }) => ReturnType<typeof createElement> }>("src/components/JobCard.tsx", {
    ...baseModules,
  }, { globals: { Date: RenderDate } });
  const createdAt = new Date("2026-10-22T11:00:00Z");
  const job: GroupedJob = {
    id: "primary", title: "Senior React Developer", company: "Example", url: "https://example.test/senior",
    createdAt, updatedAt: createdAt, categories: [], workPreferences: [], sources: [],
    applicationStatus: "INBOX", appliedAt: null,
    ...baseJob,
    relatedVariants: [{
      id: "mid", title: "Mid React Developer", url: "https://example.test/mid", createdAt, workPreferences: [], categories: [],
      sources: [{ source: "NoFluffJobs", url: "https://example.test/mid", createdAt },
        { source: "JustJoinIT", url: "https://example.test/mid-other", createdAt }],
    }],
  };
  try {
    process.env.TZ = "UTC";
    const serverHtml = renderToStaticMarkup(createElement(JobCard, { job, now, currentComparedCvHash: null, currentDescriptionHash: null }));
    process.env.TZ = "America/Los_Angeles";
    clock += 5000;
    const browserHtml = renderToStaticMarkup(createElement(JobCard, { job, now, currentComparedCvHash: null, currentDescriptionHash: null }));
    assert.equal(browserHtml, serverHtml);
    const $ = load(browserHtml);
    assert.match($.root().text(), /New/);
    assert.match($.root().text(), /22 Oct, 13:00/);
    assert.equal($("a[href='https://example.test/mid-other']").length, 1);
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
});

test("job cards render Applied badge with application date when marked as APPLIED", () => {
  const now = Date.parse("2026-10-23T00:59:59Z");
  const { JobCard } = loadSource<{ JobCard: (props: { job: GroupedJob; now: number; currentComparedCvHash: string | null; currentDescriptionHash: string | null }) => ReturnType<typeof createElement> }>("src/components/JobCard.tsx", {
    ...baseModules,
  });
  const createdAt = new Date("2026-10-20T10:00:00Z");
  const appliedAt = new Date("2026-10-21T14:30:00Z");
  const job: GroupedJob = {
    id: "primary", title: "Fullstack Engineer", company: "Acme", url: "https://example.test/job",
    createdAt, updatedAt: createdAt, categories: [], workPreferences: [], sources: [],
    relatedVariants: [], applicationStatus: "APPLIED", appliedAt,
    ...baseJob,
  };
  const html = renderToStaticMarkup(createElement(JobCard, { job, now, currentComparedCvHash: null, currentDescriptionHash: null }));
  const $ = load(html);
  assert.match($.root().text(), /Applied • 21 Oct/);
});

test("multi-source job cards use provider badges instead of a single title link", () => {
  const now = Date.parse("2026-10-23T00:59:59Z");
  const { JobCard } = loadSource<{ JobCard: (props: { job: GroupedJob; now: number; currentComparedCvHash: string | null; currentDescriptionHash: string | null }) => ReturnType<typeof createElement> }>("src/components/JobCard.tsx", {
    ...baseModules,
  });
  const createdAt = new Date("2026-10-20T10:00:00Z");
  const job: GroupedJob = {
    id: "primary", title: "Fullstack Engineer", company: "Acme", url: "https://example.test/primary",
    createdAt, updatedAt: createdAt, categories: [], workPreferences: [],
    sources: [
      { source: "JustJoinIT", url: "https://justjoin.it/job-offer/primary", createdAt },
      { source: "Pracuj.pl", url: "https://www.pracuj.pl/praca/primary,oferta,123", createdAt },
    ],
    relatedVariants: [], applicationStatus: "INBOX", appliedAt: null,
    ...baseJob,
  };

  const $ = load(renderToStaticMarkup(createElement(JobCard, { job, now, currentComparedCvHash: null, currentDescriptionHash: null })));
  assert.equal($("a[href='https://example.test/primary']").length, 0);
  assert.equal($("a[href='https://justjoin.it/job-offer/primary']").length, 1);
  assert.equal($("a[href='https://www.pracuj.pl/praca/primary,oferta,123']").length, 1);
});

test("job cards mark analysis stale when the description changes", () => {
  const now = Date.parse("2026-10-23T00:59:59Z");
  const createdAt = new Date("2026-10-20T10:00:00Z");
  const job: GroupedJob = {
    id: "primary", title: "Fullstack Engineer", company: "Acme", url: "https://example.test/job",
    createdAt, updatedAt: createdAt, categories: [], workPreferences: [], sources: [],
    relatedVariants: [], applicationStatus: "INBOX", appliedAt: null, hasDescription: true,
    interviewPrep: null,
    analysis: {
      id: "analysis-1",
      summary: "A role summary",
      requiredSkills: [],
      seniority: null,
      location: null,
      workMode: null,
      compensation: null,
      workPreferenceDiff: null,
      recommendedCvId: null,
      recommendedCvLabel: null,
      cvMatchReason: null,
      cvMatchStrengths: [],
      cvMatchGaps: [],
      descriptionHash: "old-description-hash",
      comparedCvHash: null,
      workPreferencesHash: null,
      analyzedAt: createdAt,
    },
  };

  const $ = renderJobCardWithOpenAnalysis({
    job,
    now,
    currentComparedCvHash: null,
    currentDescriptionHash: "new-description-hash",
  });
  assert.match($.root().text(), /Job, CV, or work preference data changed — re-analyze available/);
  // The header button must stay a hide/show toggle even when the result is stale.
  assert.equal($("button[title='Hide AI Analysis']").length, 1);
});

test("job cards mark analysis stale when active work preferences change", () => {
  const now = Date.parse("2026-10-23T00:59:59Z");
  const createdAt = new Date("2026-10-20T10:00:00Z");
  const job: GroupedJob = {
    id: "primary",
    title: "Fullstack Engineer",
    company: "Acme",
    url: "https://example.test/job",
    createdAt,
    updatedAt: createdAt,
    categories: [],
    workPreferences: [],
    sources: [],
    relatedVariants: [],
    applicationStatus: "INBOX",
    appliedAt: null,
    hasDescription: true,
    interviewPrep: null,
    analysis: {
      id: "analysis-1",
      summary: "A role summary",
      requiredSkills: [],
      seniority: null,
      location: null,
      workMode: null,
      compensation: null,
      workPreferenceDiff: null,
      recommendedCvId: null,
      recommendedCvLabel: null,
      cvMatchReason: null,
      cvMatchStrengths: [],
      cvMatchGaps: [],
      descriptionHash: "description-hash",
      comparedCvHash: null,
      workPreferencesHash: "old-preferences-hash",
      analyzedAt: createdAt,
    },
  };

  const $ = renderJobCardWithOpenAnalysis({
    job,
    now,
    currentComparedCvHash: null,
    currentDescriptionHash: "description-hash",
    currentWorkPreferencesHash: "new-preferences-hash",
  });
  assert.match($.root().text(), /Job, CV, or work preference data changed — re-analyze available/);
});

test("the header AI button never re-runs an existing analysis", () => {
  const { shouldStartAnalysis } = loadSource<{
    shouldStartAnalysis: (analysis: JobAnalysisSummary | null) => boolean;
  }>("src/components/JobCard.tsx", baseModules);

  assert.equal(shouldStartAnalysis(null), true);

  const staleAnalysis: JobAnalysisSummary = {
    id: "analysis-1",
    summary: "A role summary",
    requiredSkills: [],
    seniority: null,
    location: null,
    workMode: null,
    compensation: null,
    workPreferenceDiff: null,
    recommendedCvId: null,
    recommendedCvLabel: null,
    cvMatchReason: null,
    cvMatchStrengths: [],
    cvMatchGaps: [],
    descriptionHash: "old-description-hash",
    comparedCvHash: null,
    workPreferencesHash: null,
    analyzedAt: new Date("2026-10-20T10:00:00Z"),
  };

  assert.equal(shouldStartAnalysis(staleAnalysis), false);
});

test("job cards display gap feedback and missing skill badges when no CV matches", () => {
  const now = Date.parse("2026-10-23T00:59:59Z");
  const createdAt = new Date("2026-10-20T10:00:00Z");
  const job: GroupedJob = {
    id: "primary",
    title: "Frontend Developer (with German)",
    company: "Innowise",
    url: "https://example.test/job",
    createdAt,
    updatedAt: createdAt,
    categories: [],
    workPreferences: [],
    sources: [],
    relatedVariants: [],
    applicationStatus: "INBOX",
    appliedAt: null,
    hasDescription: true,
    interviewPrep: null,
    analysis: {
      id: "analysis-german",
      summary: "Frontend role requiring German language.",
      requiredSkills: ["React", "TypeScript", "German language"],
      seniority: "Mid",
      location: "Warszawa",
      workMode: null,
      compensation: null,
      workPreferenceDiff:
        "The listing is hybrid in Warsaw, while your preference is hybrid in Wrocław.",
      recommendedCvId: null,
      recommendedCvLabel: null,
      cvMatchReason:
        "None of the provided CVs mention German language proficiency.",
      cvMatchStrengths: ["React", "TypeScript"],
      cvMatchGaps: ["German language proficiency"],
      descriptionHash: "desc-hash",
      comparedCvHash: "cv-hash",
      workPreferencesHash: "pref-hash",
      analyzedAt: createdAt,
    },
  };

  const $ = renderJobCardWithOpenAnalysis({
    job,
    now,
    currentComparedCvHash: "cv-hash",
    currentDescriptionHash: "desc-hash",
    currentWorkPreferencesHash: "pref-hash",
  });

  assert.match($.root().text(), /No matching CV recommended/);
  assert.match(
    $.root().text(),
    /None of the provided CVs mention German language proficiency/
  );
  assert.match($.root().text(), /Gaps \/ Missing requirements/);
  assert.match($.root().text(), /German language proficiency/);
  assert.match($.root().text(), /Work preference difference/);
  assert.match(
    $.root().text(),
    /The listing is hybrid in Warsaw, while your preference is hybrid in Wrocław/
  );
  // Missing skill badge check
  const missingBadge = $("[title='Missing in your CVs']");
  assert.equal(missingBadge.length, 1);
  assert.match(missingBadge.text(), /German language/);
});

test("JobCard renders Expired action for active offers and Expired badge + Inbox button for EXPIRED status", () => {
  const { JobCard } = loadSource<{
    JobCard: (props: {
      job: GroupedJob;
      now: number;
      currentComparedCvHash: string | null;
      currentDescriptionHash: string | null;
    }) => ReturnType<typeof createElement>;
  }>("src/components/JobCard.tsx", { ...baseModules });

  const now = Date.parse("2026-10-23T12:00:00Z");
  const createdAt = new Date("2026-10-22T12:00:00Z");

  const activeHtml = renderToStaticMarkup(
    createElement(JobCard, {
      job: {
        id: "active-job",
        title: "Frontend Developer",
        company: "Acme",
        url: "https://example.test/active",
        createdAt,
        updatedAt: createdAt,
        categories: [],
        workPreferences: [],
        sources: [],
        relatedVariants: [],
        applicationStatus: "SAVED",
        appliedAt: null,
        expiredAt: null,
        ...baseJob,
      },
      now,
      currentComparedCvHash: null,
      currentDescriptionHash: null,
    })
  );
  const $active = load(activeHtml);
  assert.equal($active("button[title='Mark offer as expired']").length, 1);

  const expiredHtml = renderToStaticMarkup(
    createElement(JobCard, {
      job: {
        id: "expired-job",
        title: "Frontend Developer",
        company: "Acme",
        url: "https://example.test/expired",
        createdAt,
        updatedAt: createdAt,
        categories: [],
        workPreferences: [],
        sources: [],
        relatedVariants: [],
        applicationStatus: "EXPIRED",
        appliedAt: null,
        expiredAt: new Date("2026-10-23T10:00:00Z"),
        ...baseJob,
      },
      now,
      currentComparedCvHash: null,
      currentDescriptionHash: null,
    })
  );
  const $expired = load(expiredHtml);
  assert.match($expired.root().text(), /Expired/);
  assert.equal($expired("button[title='Mark offer as expired']").length, 0);
  assert.equal($expired("button[title='Move back to Inbox']").length, 1);

  const appliedHtml = renderToStaticMarkup(
    createElement(JobCard, {
      job: {
        id: "applied-job",
        title: "Frontend Developer",
        company: "Acme",
        url: "https://example.test/applied",
        createdAt,
        updatedAt: createdAt,
        categories: [],
        workPreferences: [],
        sources: [],
        relatedVariants: [],
        applicationStatus: "APPLIED",
        appliedAt: createdAt,
        expiredAt: null,
        ...baseJob,
      },
      now,
      currentComparedCvHash: null,
      currentDescriptionHash: null,
    })
  );
  const $applied = load(appliedHtml);
  assert.equal($applied("button[title='Mark offer as expired']").length, 0);
});

test("JobCard keeps cached AI analysis and interview prep collapsed by default", () => {
  const { JobCard } = loadSource<{
    JobCard: (props: {
      job: GroupedJob;
      now: number;
      currentComparedCvHash: string | null;
      currentDescriptionHash: string | null;
    }) => ReturnType<typeof createElement>;
  }>("src/components/JobCard.tsx", {
    ...baseModules,
    react: {
      useState: (initial: unknown) => [initial, () => {}],
      useTransition: () => [false, (fn: () => void) => fn()],
    },
  });

  const now = Date.parse("2026-10-23T12:00:00Z");
  const createdAt = new Date("2026-10-22T12:00:00Z");
  const html = renderToStaticMarkup(
    createElement(JobCard, {
      job: {
        id: "analyzed-job",
        title: "Frontend Developer",
        company: "Acme",
        url: "https://example.test/analyzed",
        createdAt,
        updatedAt: createdAt,
        categories: [],
        workPreferences: [],
        sources: [],
        relatedVariants: [],
        applicationStatus: "INBOX",
        appliedAt: null,
        expiredAt: null,
        hasDescription: true,
        interviewPrep: {
          id: "prep-1",
          technicalQuestions: ["Unique cached prep question"],
          behavioralQuestions: [],
          talkingPoints: [],
          questionsToAsk: [],
          redFlags: [],
          prepPriorities: [],
          descriptionHash: "desc-hash",
          comparedCvHash: "cv-hash",
          preparedAt: createdAt,
        },
        analysis: {
          id: "analysis-1",
          summary: "Unique cached summary text",
          requiredSkills: ["React"],
          seniority: "Senior",
          location: "Remote",
          workMode: "Remote",
          compensation: null,
          workPreferenceDiff: null,
          recommendedCvId: null,
          recommendedCvLabel: null,
          cvMatchReason: null,
          cvMatchStrengths: [],
          cvMatchGaps: [],
          descriptionHash: "desc-hash",
          comparedCvHash: "cv-hash",
          workPreferencesHash: "pref-hash",
          analyzedAt: createdAt,
        },
      },
      now,
      currentComparedCvHash: "cv-hash",
      currentDescriptionHash: "desc-hash",
    })
  );

  const $ = load(html);
  assert.doesNotMatch($.root().text(), /Unique cached summary text/);
  assert.doesNotMatch($.root().text(), /Unique cached prep question/);
  assert.match($.root().text(), /AI Analysis/);
  assert.match($.root().text(), /Prep/);
});

function findByAria(
  node: unknown,
  label: string
): { props: { onChange?: (e: { target: { value: string } }) => void } } | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByAria(child, label);
      if (found) return found;
    }
    return null;
  }
  const el = node as {
    props?: {
      "aria-label"?: string;
      children?: unknown;
      onChange?: (e: { target: { value: string } }) => void;
    };
  };
  if (el.props?.["aria-label"] === label) {
    return el as { props: { onChange?: (e: { target: { value: string } }) => void } };
  }
  return el.props?.children ? findByAria(el.props.children, label) : null;
}

function findFormWithDateInput(
  node: unknown
): { props: { onSubmit?: (e: { preventDefault: () => void }) => void } } | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findFormWithDateInput(child);
      if (found) return found;
    }
    return null;
  }
  const el = node as {
    type?: string;
    props?: {
      children?: unknown;
      onSubmit?: (e: { preventDefault: () => void }) => void;
    };
  };
  if (el.type === "form" && findByAria(el, "Applied date")) {
    return el as { props: { onSubmit?: (e: { preventDefault: () => void }) => void } };
  }
  return el.props?.children ? findFormWithDateInput(el.props.children) : null;
}

function setupEditableJobCard({
  initialClock,
  actionImpl,
}: {
  initialClock: number;
  actionImpl: (
    jobId: string,
    status: string,
    appliedDate?: string | null
  ) => Promise<{ success?: boolean; error?: string; appliedAt?: Date | null }>;
}) {
  let clock = initialClock;
  class MockDate extends Date {
    static now() {
      return clock;
    }
  }
  const states: unknown[] = [];
  let stateIndex = 0;
  const timedAppliedDateLib = loadSource<typeof import("../../src/lib/applied-date.ts")>(
    "src/lib/applied-date.ts",
    {},
    { globals: { Date: MockDate } }
  );
  const { JobCard } = loadSource<{
    JobCard: (props: {
      job: GroupedJob;
      now: number;
      currentComparedCvHash: string | null;
      currentDescriptionHash: string | null;
    }) => ReturnType<typeof createElement>;
  }>(
    "src/components/JobCard.tsx",
    {
      ...baseModules,
      "@/lib/applied-date": timedAppliedDateLib,
      react: {
        useState: (initial: unknown) => {
          const idx = stateIndex++;
          if (!(idx in states)) {
            states[idx] =
              typeof initial === "function" ? (initial as () => unknown)() : initial;
          }
          return [
            states[idx],
            (next: unknown) => {
              states[idx] =
                typeof next === "function"
                  ? (next as (prev: unknown) => unknown)(states[idx])
                  : next;
            },
          ];
        },
        useTransition: () => [false, (fn: () => void) => fn()],
      },
      "@/app/actions/job": {
        updateGroupedJobStatus: actionImpl,
      },
    },
    { globals: { Date: MockDate } }
  );

  return {
    setClock(nextClock: number) {
      clock = nextClock;
    },
    renderTree(props: Parameters<typeof JobCard>[0]) {
      stateIndex = 0;
      return JobCard(props);
    },
    renderHtml(props: Parameters<typeof JobCard>[0]) {
      stateIndex = 0;
      return load(renderToStaticMarkup(createElement(JobCard, props)));
    },
  };
}

test("JobCard allows editing appliedAt date inline across midnight and saves custom dates", () => {
  const calls: Array<{ jobId: string; status: string; appliedDate?: string | null }> = [];
  const serverNow = Date.parse("2026-12-10T20:00:00Z");
  const appliedAt = new Date("2026-12-10T12:00:00Z");

  const harness = setupEditableJobCard({
    initialClock: Date.parse("2026-12-11T12:00:00Z"),
    actionImpl: async (jobId, status, appliedDate) => {
      calls.push({ jobId, status, appliedDate });
      return { success: true };
    },
  });

  const props = {
    job: {
      id: "applied-job",
      title: "Frontend Developer",
      company: "Acme",
      url: "https://example.test/applied",
      createdAt: appliedAt,
      updatedAt: appliedAt,
      categories: [],
      workPreferences: [],
      sources: [],
      relatedVariants: [],
      applicationStatus: "APPLIED" as const,
      appliedAt,
      expiredAt: null,
      ...baseJob,
    },
    now: serverNow,
    currentComparedCvHash: null,
    currentDescriptionHash: null,
  };

  // Even though server `now` was Dec 10, live clock is Dec 11 when editor opens.
  const tree1 = harness.renderTree(props);
  const editBtn = findElementByTitle(tree1, "Edit applied date");
  assert.ok(editBtn);
  editBtn.props.onClick?.();

  const $edit = harness.renderHtml(props);
  const dateInput = $edit("input[type='date'][aria-label='Applied date']");
  assert.equal(dateInput.length, 1);
  assert.equal(dateInput.attr("value"), "2026-12-10");
  assert.equal(dateInput.attr("max"), "2026-12-11");

  const tree2 = harness.renderTree(props);
  findByAria(tree2, "Applied date")?.props.onChange?.({
    target: { value: "2026-12-11" },
  });
  const tree3 = harness.renderTree(props);
  findFormWithDateInput(tree3)?.props.onSubmit?.({ preventDefault() {} });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    jobId: "applied-job",
    status: "APPLIED",
    appliedDate: "2026-12-11",
  });

  const $saved = harness.renderHtml(props);
  assert.match($saved.root().text(), /Applied • 11 Dec/);
});

test("JobCard rejects future applied dates client-side and reverts optimistic edits on server error", async () => {
  let actionCalls = 0;
  const serverNow = Date.parse("2026-12-11T12:00:00Z");
  const appliedAt = new Date("2026-12-10T12:00:00Z");

  const harness = setupEditableJobCard({
    initialClock: serverNow,
    actionImpl: async () => {
      actionCalls++;
      return { error: "Database write failed" };
    },
  });

  const props = {
    job: {
      id: "applied-job",
      title: "Frontend Developer",
      company: "Acme",
      url: "https://example.test/applied",
      createdAt: appliedAt,
      updatedAt: appliedAt,
      categories: [],
      workPreferences: [],
      sources: [],
      relatedVariants: [],
      applicationStatus: "APPLIED" as const,
      appliedAt,
      expiredAt: null,
      ...baseJob,
    },
    now: serverNow,
    currentComparedCvHash: null,
    currentDescriptionHash: null,
  };

  findElementByTitle(harness.renderTree(props), "Edit applied date")?.props.onClick?.();

  // 1. Future date rejected client-side without calling server action
  findByAria(harness.renderTree(props), "Applied date")?.props.onChange?.({
    target: { value: "2026-12-12" },
  });
  findFormWithDateInput(harness.renderTree(props))?.props.onSubmit?.({
    preventDefault() {},
  });

  assert.equal(actionCalls, 0);
  const $futureErr = harness.renderHtml(props);
  assert.match($futureErr("[role='alert']").text(), /cannot be in the future/i);
  assert.equal($futureErr("input[type='date'][aria-label='Applied date']").length, 1);

  // 2. Valid date fails on server -> reopens draft with submitted value and restores prevAppliedAt
  findByAria(harness.renderTree(props), "Applied date")?.props.onChange?.({
    target: { value: "2026-12-03" },
  });
  findFormWithDateInput(harness.renderTree(props))?.props.onSubmit?.({
    preventDefault() {},
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(actionCalls, 1);
  const $serverErr = harness.renderHtml(props);
  assert.match($serverErr("[role='alert']").text(), /Database write failed/);
  assert.equal(
    $serverErr("input[type='date'][aria-label='Applied date']").attr("value"),
    "2026-12-03"
  );

  // Canceling after rollback shows the restored original badge date (10 Dec)
  findElementByTitle(harness.renderTree(props), "Cancel editing applied date")?.props.onClick?.();
  const $restored = harness.renderHtml(props);
  assert.match($restored.root().text(), /Applied • 10 Dec/);
});

