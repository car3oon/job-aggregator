import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import type { GroupedJob } from "../../src/lib/job-grouping.ts";
import { loadSource } from "../helpers.ts";

const require = createRequire(import.meta.url);
const { createElement } = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
const { load } = require("cheerio") as typeof import("cheerio");

const searchLib = loadSource<typeof import("../../src/lib/dashboard-search.ts")>(
  "src/lib/dashboard-search.ts",
  {},
);
const groupingLib = loadSource<typeof import("../../src/lib/job-grouping.ts")>(
  "src/lib/job-grouping.ts",
  {},
);
const appliedDateLib = loadSource<typeof import("../../src/lib/applied-date.ts")>(
  "src/lib/applied-date.ts",
  {},
);

function makeGroupedJob(overrides: Partial<GroupedJob> = {}): GroupedJob {
  const now = new Date("2026-12-10T10:00:00Z");
  return {
    id: "job-1",
    title: "Senior Frontend Engineer",
    company: "Acme Corp",
    url: "https://justjoin.it/offers/acme-fe",
    createdAt: now,
    updatedAt: now,
    categories: [],
    workPreferences: [],
    sources: [{ source: "JustJoinIT", url: "https://justjoin.it/offers/acme-fe", createdAt: now }],
    relatedVariants: [],
    applicationStatus: "INBOX",
    appliedAt: null,
    rejectedAt: null,
    hasDescription: false,
    analysis: null,
    interviewPrep: null,
    ...overrides,
  };
}

describe("Dashboard filters, sorting, and quick triage", () => {
  test("buildDashboardUrl preserves pref, source, and non-default sort cleanly", () => {
    assert.equal(
      searchLib.buildDashboardUrl({
        category: "react",
        status: "applied",
        q: "Next.js",
        pref: "pref-remote",
        source: "Pracuj.pl",
        sort: "oldest",
        page: 2,
      }),
      "/?category=react&status=applied&q=Next.js&pref=pref-remote&source=Pracuj.pl&sort=oldest&page=2",
    );

    assert.equal(
      searchLib.buildDashboardUrl({
        status: "inbox",
        pref: "  ",
        source: "",
        sort: "default",
        page: 1,
      }),
      "/",
    );

    assert.equal(searchLib.normalizeSortOption("OLDEST"), "oldest");
    assert.equal(searchLib.normalizeSortOption("POSTED"), "posted");
    assert.equal(searchLib.normalizeSortOption("unknown"), "default");
    assert.equal(searchLib.normalizeSortForStatus("posted", "inbox"), "default");
    assert.equal(searchLib.normalizeSortForStatus("posted", "saved"), "default");
    assert.equal(searchLib.normalizeSortForStatus("posted", "applied"), "posted");
    assert.equal(searchLib.normalizeSortForStatus("posted", "rejected"), "posted");
    assert.equal(searchLib.normalizeSortForStatus("oldest", "inbox"), "oldest");
  });

  test("filterGroupedJobs filters post-grouping while preserving multi-portal badges and variant matches", () => {
    const multiPortalJob = makeGroupedJob({
      id: "multi-1",
      workPreferences: [{ id: "pref-hybrid", name: "Hybrid" }],
      sources: [
        { source: "JustJoinIT", url: "https://justjoin.it/1", createdAt: new Date("2026-12-10T10:00:00Z") },
        { source: "Pracuj.pl", url: "https://pracuj.pl/1", createdAt: new Date("2026-12-09T10:00:00Z") },
      ],
      relatedVariants: [
        {
          id: "variant-1",
          title: "Frontend Engineer (Remote)",
          url: "https://nofluffjobs.com/1",
          sources: [{ source: "NoFluffJobs", url: "https://nofluffjobs.com/1", createdAt: new Date("2026-12-09T10:00:00Z") }],
          createdAt: new Date("2026-12-09T10:00:00Z"),
          workPreferences: [{ id: "pref-remote", name: "Remote" }],
          categories: [],
        },
      ],
    });

    const otherJob = makeGroupedJob({
      id: "other-1",
      workPreferences: [{ id: "pref-onsite", name: "Onsite" }],
      sources: [{ source: "Theprotocol.it", url: "https://theprotocol.it/1", createdAt: new Date("2026-12-10T10:00:00Z") }],
    });

    // Matches variant work preference + case-insensitive source on primary card
    const byPrefAndSource = searchLib.filterGroupedJobs([multiPortalJob, otherJob], {
      pref: "pref-remote",
      source: "pracuj.pl",
    });
    assert.equal(byPrefAndSource.length, 1);
    assert.equal(byPrefAndSource[0].id, "multi-1");
    // Multi-portal pills remain intact after filtering
    assert.deepEqual(byPrefAndSource[0].sources.map((s) => s.source), ["JustJoinIT", "Pracuj.pl"]);

    // Matches source inside a related variant
    const byVariantSource = searchLib.filterGroupedJobs([multiPortalJob, otherJob], {
      source: "NoFluffJobs",
    });
    assert.deepEqual(byVariantSource.map((j) => j.id), ["multi-1"]);
  });

  test("collectAvailableSources derives distinct sources from grouped jobs and variants", () => {
    const jobs = [
      makeGroupedJob({
        id: "j1",
        sources: [{ source: "LinkedIn", url: "https://linkedin.com/1", createdAt: new Date() }],
        relatedVariants: [
          {
            id: "v1",
            title: "Variant",
            url: "https://pracuj.pl/1",
            sources: [{ source: "Pracuj.pl", url: "https://pracuj.pl/1", createdAt: new Date() }],
            createdAt: new Date(),
            workPreferences: [],
            categories: [],
          },
        ],
      }),
    ];
    assert.deepEqual(
      Array.from(searchLib.collectAvailableSources(jobs, "Manual")),
      ["LinkedIn", "Manual", "Pracuj.pl"],
    );
  });

  test("sortGroupedJobs reverses context axis for oldest and keeps posted override separate", () => {
    const olderPostedAppliedRecently = makeGroupedJob({
      id: "applied-recent",
      createdAt: new Date("2026-12-01T10:00:00Z"),
      applicationStatus: "APPLIED",
      appliedAt: new Date("2026-12-15T12:00:00Z"),
    });
    const newerPostedAppliedEarlier = makeGroupedJob({
      id: "applied-earlier",
      createdAt: new Date("2026-12-10T10:00:00Z"),
      applicationStatus: "APPLIED",
      appliedAt: new Date("2026-12-11T12:00:00Z"),
    });

    assert.deepEqual(
      Array.from(
        searchLib.sortGroupedJobs([newerPostedAppliedEarlier, olderPostedAppliedRecently], {
          status: "applied",
          sort: "default",
        }),
        (j) => j.id,
      ),
      ["applied-recent", "applied-earlier"],
    );

    assert.deepEqual(
      Array.from(
        searchLib.sortGroupedJobs([olderPostedAppliedRecently, newerPostedAppliedEarlier], {
          status: "applied",
          sort: "oldest",
        }),
        (j) => j.id,
      ),
      ["applied-earlier", "applied-recent"],
    );

    assert.deepEqual(
      Array.from(
        searchLib.sortGroupedJobs([olderPostedAppliedRecently, newerPostedAppliedEarlier], {
          status: "applied",
          sort: "posted",
        }),
        (j) => j.id,
      ),
      ["applied-earlier", "applied-recent"],
    );

    const groupedRejected = groupingLib.groupJobs([
      {
        id: "rej-old",
        title: "Backend Developer",
        company: "Beta",
        url: "https://justjoin.it/rej-old",
        source: "JustJoinIT",
        createdAt: new Date("2026-12-12T10:00:00Z"),
        updatedAt: new Date("2026-12-12T10:00:00Z"),
        applicationStatus: "REJECTED",
        rejectedAt: new Date("2026-12-12T15:00:00Z"),
      },
      {
        id: "rej-new",
        title: "Platform Engineer",
        company: "Gamma",
        url: "https://justjoin.it/rej-new",
        source: "JustJoinIT",
        createdAt: new Date("2026-12-05T10:00:00Z"),
        updatedAt: new Date("2026-12-15T15:00:00Z"),
        applicationStatus: "REJECTED",
        rejectedAt: new Date("2026-12-15T15:00:00Z"),
      },
    ]);

    assert.deepEqual(
      Array.from(
        searchLib.sortGroupedJobs(groupedRejected, { status: "rejected", sort: "default" }),
        (j) => j.id,
      ),
      ["rej-new", "rej-old"],
    );
  });

  test("DashboardFilters renders active work preferences, sources, sort labels, and Clear filters button", () => {
    const { DashboardFilters } = loadSource<typeof import("../../src/components/DashboardFilters.tsx")>(
      "src/components/DashboardFilters.tsx",
      {
        "next/navigation": { useRouter: () => ({ push: () => {} }) },
        "lucide-react": require("lucide-react"),
        "@/lib/dashboard-search": searchLib,
        "@/components/ui/button": {
          Button: ({ children, ...props }: Record<string, unknown>) => createElement("button", props, children as never),
        },
        "react/jsx-runtime": require("react/jsx-runtime"),
      },
    );

    const idleHtml = renderToStaticMarkup(
      createElement(DashboardFilters, {
        workPreferences: [{ id: "pref-remote", name: "Remote" }],
        sources: ["JustJoinIT", "Manual"],
        currentStatus: "applied",
        currentQuery: "",
        currentPref: "",
        currentSource: "",
        currentSort: "default",
      }),
    );
    const $idle = load(idleHtml);
    assert.equal($idle("select[aria-label='Filter by work preference'] option").length, 2);
    assert.equal($idle("select[aria-label='Filter by source portal'] option").length, 3);
    assert.match($idle("select[aria-label='Sort offers'] option[value='default']").text(), /Applied date \(Newest\)/);
    assert.match($idle("select[aria-label='Sort offers'] option[value='oldest']").text(), /Applied date \(Oldest\)/);
    assert.match($idle("select[aria-label='Sort offers'] option[value='posted']").text(), /Posted date/);
    assert.equal($idle("button:contains('Clear filters')").length, 0);

    const activeHtml = renderToStaticMarkup(
      createElement(DashboardFilters, {
        workPreferences: [{ id: "pref-remote", name: "Remote" }],
        sources: ["JustJoinIT", "Manual"],
        currentStatus: "inbox",
        currentQuery: "",
        currentPref: "pref-remote",
        currentSource: "",
        currentSort: "default",
      }),
    );
    const $active = load(activeHtml);
    assert.equal($active("button:contains('Clear filters')").length, 1);
  });

  test("JobCard Undo toast restores APPLIED date as well as REJECTED and EXPIRED timestamps", async () => {
    const actionCalls: Array<{
      jobId: string;
      status: string;
      appliedDate?: string | null;
      timestamps?: { rejectedAt?: string | Date | null; expiredAt?: string | Date | null };
    }> = [];
    const addedToasts: Array<{
      title?: string;
      actionProps?: { children?: string; onClick?: () => void };
    }> = [];

    const setupCard = () => {
      const states: unknown[] = [];
      let stateIdx = 0;
      const { JobCard } = loadSource<{
        JobCard: (props: Record<string, unknown>) => unknown;
      }>("src/components/JobCard.tsx", {
        react: {
          useState: (initial: unknown) => {
            const i = stateIdx++;
            if (!(i in states)) states[i] = initial;
            return [
              states[i],
              (next: unknown) => {
                states[i] = typeof next === "function" ? (next as (p: unknown) => unknown)(states[i]) : next;
              },
            ];
          },
          useTransition: () => [false, (fn: () => void | Promise<void>) => void fn()],
        },
        "@/app/actions/job": {
          updateGroupedJobStatus: async (
            jobId: string,
            status: string,
            appliedDate?: string | null,
            timestamps?: { rejectedAt?: string | Date | null; expiredAt?: string | Date | null },
          ) => {
            actionCalls.push({ jobId, status, appliedDate, timestamps });
            return { success: true };
          },
        },
        "@/lib/applied-date": appliedDateLib,
        "@/app/actions/jobAnalysisActions": { analyzeJob: async () => ({ ok: false, error: "mock" }) },
        "@/app/actions/interviewPrepActions": { generateInterviewPrep: async () => ({ ok: false, error: "mock" }) },
        "@/components/ui/toast": {
          toast: {
            add: (entry: { title?: string; actionProps?: { children?: string; onClick?: () => void } }) => {
              addedToasts.push(entry);
              return `toast-${addedToasts.length}`;
            },
          },
        },
        "@/lib/utils": {
          cn: (...args: unknown[]) => args.flat().filter((x): x is string => typeof x === "string" && x.length > 0).join(" "),
        },
        "react/jsx-runtime": require("react/jsx-runtime"),
        "lucide-react": require("lucide-react"),
      });

      return (job: GroupedJob) => {
        stateIdx = 0;
        return JobCard({
          job,
          now: Date.now(),
          currentComparedCvHash: null,
          currentDescriptionHash: null,
        });
      };
    };

    const findButtonByTitle = (node: unknown, title: string): { props: { onClick?: () => void } } | null => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const child of node) {
          const hit = findButtonByTitle(child, title);
          if (hit) return hit;
        }
        return null;
      }
      const el = node as { props?: { title?: string; children?: unknown; onClick?: () => void } };
      if (el.props?.title === title) return el as { props: { onClick?: () => void } };
      return el.props?.children ? findButtonByTitle(el.props.children, title) : null;
    };

    const appliedAt = new Date("2026-12-04T12:00:00Z");
    const renderApplied = setupCard();
    const appliedTree = renderApplied(
      makeGroupedJob({ id: "job-applied-1", applicationStatus: "APPLIED", appliedAt }),
    );
    findButtonByTitle(appliedTree, "Reject offer")?.props.onClick?.();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(addedToasts[0].title, "Moved to Rejected");
    addedToasts[0].actionProps?.onClick?.();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(actionCalls[1], {
      jobId: "job-applied-1",
      status: "APPLIED",
      appliedDate: "2026-12-04",
      timestamps: undefined,
    });

    const originalRejectedAt = new Date("2026-12-02T09:15:00Z");
    const renderRejected = setupCard();
    const rejectedTree = renderRejected(
      makeGroupedJob({
        id: "job-rejected-1",
        applicationStatus: "REJECTED",
        rejectedAt: originalRejectedAt,
      }),
    );
    findButtonByTitle(rejectedTree, "Save for later")?.props.onClick?.();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(addedToasts[1].title, "Moved to Saved");
    addedToasts[1].actionProps?.onClick?.();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(JSON.parse(JSON.stringify(actionCalls[3])), {
      jobId: "job-rejected-1",
      status: "REJECTED",
      timestamps: { rejectedAt: originalRejectedAt.toISOString() },
    });
    assert.equal(actionCalls[3].appliedDate, undefined);
  });

  test("bulkUpdateGroupedJobStatus deduplicates siblings, skips already-matching groups, and rejects over-limit batches", async () => {
    const updateCalls: Array<{ where: unknown; data: Record<string, unknown> }> = [];
    let txCalls = 0;
    const mockRows = [
      {
        id: "j1",
        title: "React Dev",
        company: "Acme",
        source: "JustJoinIT",
        url: "https://justjoin.it/acme-react",
        createdAt: new Date("2026-12-10T10:00:00Z"),
        expiredAt: null,
        rejectedAt: null,
        applicationStatus: "INBOX" as const,
        appliedAt: null,
      },
      {
        id: "j2",
        title: "React Dev",
        company: "Acme",
        source: "Pracuj.pl",
        url: "https://pracuj.pl/acme-react,oferta,1",
        createdAt: new Date("2026-12-09T10:00:00Z"),
        expiredAt: null,
        rejectedAt: null,
        applicationStatus: "INBOX" as const,
        appliedAt: null,
      },
      {
        id: "j3",
        title: "Node Dev",
        company: "Beta",
        source: "NoFluffJobs",
        url: "https://nofluffjobs.com/beta-node",
        createdAt: new Date("2026-12-08T10:00:00Z"),
        expiredAt: null,
        rejectedAt: null,
        applicationStatus: "APPLIED" as const,
        appliedAt: new Date("2026-12-09T12:00:00Z"),
      },
      {
        id: "j4",
        title: "Vue Dev",
        company: "Delta",
        source: "JustJoinIT",
        url: "https://justjoin.it/delta-vue",
        createdAt: new Date("2026-12-07T10:00:00Z"),
        expiredAt: new Date("2026-12-11T10:00:00Z"),
        rejectedAt: null,
        applicationStatus: "EXPIRED" as const,
        appliedAt: null,
      },
    ];

    const tx = {
      job: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          mockRows.find((r) => r.id === where.id) ?? null,
        findMany: async () => mockRows,
        updateMany: async (args: { where: { id: { in?: string[] } | string }; data: Record<string, unknown> }) => {
          updateCalls.push(args);
          const count = Array.isArray((args.where.id as { in?: string[] }).in)
            ? (args.where.id as { in: string[] }).in.length
            : 1;
          return { count };
        },
      },
    };

    const { bulkUpdateGroupedJobStatus, MAX_BULK_STATUS_JOB_IDS } = loadSource<
      typeof import("../../src/lib/grouped-job-status.ts")
    >("src/lib/grouped-job-status.ts", {
      "@/lib/prisma": {
        prisma: {
          $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => {
            txCalls++;
            return fn(tx);
          },
        },
      },
      "@/lib/applied-date": appliedDateLib,
      "@/lib/job-grouping": groupingLib,
    });

    const tooMany = Array.from({ length: MAX_BULK_STATUS_JOB_IDS + 1 }, (_, idx) => `id-${idx}`);
    const limitRes = await bulkUpdateGroupedJobStatus(tooMany, "REJECTED");
    assert.deepEqual(JSON.parse(JSON.stringify(limitRes)), {
      success: false,
      message: `Cannot update more than ${MAX_BULK_STATUS_JOB_IDS} offers at once.`,
    });
    assert.equal(txCalls, 0);

    // Passing both j1 and j2 (same group), j3 (applied group), and j4 (already EXPIRED)
    const res = await bulkUpdateGroupedJobStatus(["j1", "j2", "j3", "j4"], "EXPIRED");
    assert.deepEqual(JSON.parse(JSON.stringify(res)), {
      success: true,
      updatedCount: 3,
      updatedGroupCount: 1,
      preservedAppliedCount: 1,
    });
    // j2 skipped as sibling of j1; j4 skipped because it is already EXPIRED
    assert.equal(updateCalls.length, 2);
    assert.equal(updateCalls[0].data.applicationStatus, "EXPIRED");
    assert.equal(updateCalls[1].data.applicationStatus, "APPLIED");
  });

  test("BulkJobList reports grouped offer counts, preserves Applied status accurately, and hides Save/Expire on Applied", async () => {
    const bulkCalls: Array<{ jobIds: string[]; status: string }> = [];
    const toastCalls: Array<{ title?: string; type?: string }> = [];
    let mockedResponse: {
      success: boolean;
      updatedCount: number;
      updatedGroupCount: number;
      preservedAppliedCount: number;
    } = {
      success: true,
      updatedCount: 3,
      updatedGroupCount: 1,
      preservedAppliedCount: 0,
    };
    const states: unknown[] = [];
    let stateIdx = 0;

    const { BulkJobList } = loadSource<{
      BulkJobList: (props: Record<string, unknown>) => unknown;
    }>("src/components/BulkJobList.tsx", {
      react: {
        useState: (initial: unknown) => {
          const idx = stateIdx++;
          if (!(idx in states)) states[idx] = initial;
          return [
            states[idx],
            (next: unknown) => {
              states[idx] = typeof next === "function" ? (next as (p: unknown) => unknown)(states[idx]) : next;
            },
          ];
        },
        useTransition: () => [false, (fn: () => void | Promise<void>) => void fn()],
      },
      "lucide-react": require("lucide-react"),
      "@/app/actions/job": {
        bulkUpdateGroupedJobStatus: async (jobIds: string[], status: string) => {
          bulkCalls.push({ jobIds, status });
          return mockedResponse;
        },
      },
      "@/components/JobCard": {
        JobCard: ({ job, isSelected }: { job: GroupedJob; isSelected: boolean }) =>
          createElement("div", { "data-job-id": job.id, "data-selected": String(isSelected) }),
      },
      "@/components/ui/button": {
        Button: ({ children, ...props }: Record<string, unknown>) => createElement("button", props, children as never),
      },
      "@/components/ui/toast": {
        toast: {
          add: (entry: { title?: string; type?: string }) => {
            toastCalls.push(entry);
            return "toast-bulk";
          },
        },
      },
      "react/jsx-runtime": require("react/jsx-runtime"),
    });

    const jobs = [makeGroupedJob({ id: "b1" }), makeGroupedJob({ id: "b2" })];
    const findNode = (
      node: unknown,
      predicate: (el: { type: unknown; props: Record<string, unknown> }) => boolean,
    ): { type: unknown; props: Record<string, unknown> } | null => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const child of node) {
          const found = findNode(child, predicate);
          if (found) return found;
        }
        return null;
      }
      const el = node as { type: unknown; props?: Record<string, unknown> };
      if (el.props) {
        if (predicate({ type: el.type, props: el.props })) return { type: el.type, props: el.props };
        if ("children" in el.props) return findNode(el.props.children, predicate);
      }
      return null;
    };

    const props = {
      jobs,
      now: Date.now(),
      currentComparedCvHash: null,
      currentWorkPreferencesHash: null,
      descriptionHashes: {},
      currentStatus: "inbox",
    };

    stateIdx = 0;
    const initialTree = BulkJobList(props);
    const selectAllInput = findNode(
      initialTree,
      (el) => el.type === "input" && el.props["aria-label"] === "Select all offers on this page",
    );
    assert.ok(selectAllInput);
    (selectAllInput.props.onChange as () => void)();

    stateIdx = 0;
    const selectedTree = BulkJobList(props);
    const rejectBtn = findNode(
      selectedTree,
      (el) =>
        typeof el.props.onClick === "function" &&
        Array.isArray(el.props.children) &&
        el.props.children.includes("Reject"),
    );
    assert.ok(rejectBtn);
    // 1 grouped offer spanning 3 DB provider rows -> reports "1 offer", not "3 offers"
    mockedResponse = {
      success: true,
      updatedCount: 3,
      updatedGroupCount: 1,
      preservedAppliedCount: 0,
    };
    (rejectBtn.props.onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(JSON.parse(JSON.stringify(bulkCalls)), [{ jobIds: ["b1", "b2"], status: "REJECTED" }]);
    assert.equal(toastCalls[0].title, "Moved 1 offer to Rejected");

    // Mixed selection on "all" tab expiring 1 active + 1 applied group
    (selectAllInput.props.onChange as () => void)();
    stateIdx = 0;
    const allTabTree = BulkJobList({ ...props, currentStatus: "all" });
    const expireBtn = findNode(
      allTabTree,
      (el) =>
        typeof el.props.onClick === "function" &&
        Array.isArray(el.props.children) &&
        el.props.children.includes("Expire"),
    );
    assert.ok(expireBtn);
    mockedResponse = {
      success: true,
      updatedCount: 2,
      updatedGroupCount: 1,
      preservedAppliedCount: 1,
    };
    (expireBtn.props.onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(toastCalls[1].title, "Moved 1 offer to Expired (1 Applied kept in Applied)");

    // Applied tab hides Save and Expire actions
    (selectAllInput.props.onChange as () => void)();
    stateIdx = 0;
    const appliedTabTree = BulkJobList({ ...props, currentStatus: "applied" });
    assert.equal(
      findNode(
        appliedTabTree,
        (el) => Array.isArray(el.props.children) && el.props.children.includes("Save"),
      ),
      null,
    );
    assert.equal(
      findNode(
        appliedTabTree,
        (el) => Array.isArray(el.props.children) && el.props.children.includes("Expire"),
      ),
      null,
    );
  });
});
