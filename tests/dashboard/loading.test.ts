import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { describe, test } from "node:test";
import { loadSource } from "../helpers.ts";

type Element = {
  type: unknown;
  props: { children?: unknown; fallback?: Element; [key: string]: unknown };
  key?: string;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function render(element: Element): Promise<Element> {
  const component = element.type as (props: Element["props"]) => Element | Promise<Element>;
  return Promise.resolve(component(element.props));
}

function findBoundary(node: unknown, suspense: symbol): Element | undefined {
  if (Array.isArray(node)) return node.map(child => findBoundary(child, suspense)).find(Boolean);
  if (!node || typeof node !== "object") return;
  const element = node as Element;
  return element.type === suspense ? element : findBoundary(element.props?.children, suspense);
}

function fixture() {
  const metadata = deferred<{ id: string; slug: string; name: string; keywords: string[]; excluded: string[] }[]>();
  const inboxJobs = deferred<{
    id: string;
    title: string;
    company: string | null;
    url: string;
    source: string;
    createdAt: Date;
    updatedAt: Date;
    categories: { id: string }[];
  }[]>();
  const jobs = deferred<unknown[]>();
  const reads: string[] = [];
  let jobQuery: unknown;
  let inboxJobQuery: unknown;
  let categoryQuery: unknown;
  const suspense = Symbol("Suspense");
  const jsx = (type: unknown, props: Element["props"], key?: string) => ({ type, props, key });
  const home = loadSource<{ default: (input: { searchParams: Promise<{ category?: string; status?: string; page?: string }> }) => Promise<Element> }>("src/app/page.tsx", {
    "@/lib/auth": { isAuthenticated: async () => true },
    "@/lib/prisma": { prisma: {
      category: { findMany: (query: unknown) => { reads.push("categories"); categoryQuery = query; return metadata.promise; } },
      workPreference: { findMany: async () => { reads.push("preferences"); return []; } },
      scraperUrl: { findMany: async () => { reads.push("sources"); return []; } },
      cvVersion: { findMany: async () => [] },
      job: {
        findMany: (query: Record<string, unknown>) => {
          const select = query.select as Record<string, unknown> | undefined;
          const include = query.include as Record<string, unknown> | undefined;
          if (select?.categories) {
            reads.push("inboxJobs");
            inboxJobQuery = query;
            return inboxJobs.promise;
          }
          if (include?.categories) {
            reads.push("jobs");
            jobQuery = query;
            return jobs.promise;
          }
          throw new Error(`Unexpected prisma.job.findMany query shape: ${JSON.stringify(query)}`);
        },
      },
    } },
    "@/lib/cv-hash": {
      computeComparedCvHash: () => null,
      computeWorkPreferencesHash: () => "preferences-hash",
    },
    react: { Suspense: suspense },
    "react/jsx-runtime": { jsx, jsxs: jsx }, "next/link": () => {}, "lucide-react": {},
    "@/components/ui/button": {}, "@/components/RunScraperButton": {},
    "@/components/DashboardSkeleton": { DashboardSkeleton: () => null, JobListSkeleton: () => null },
    "@/components/DashboardSearch": { DashboardSearch: () => null },
    "@/components/DashboardFilters": { DashboardFilters: () => null },
    "@/lib/dashboard-search": loadSource("src/lib/dashboard-search.ts", {}),
    "@/components/JobCard": { JobCard: () => null },
    "@/components/BulkJobList": { BulkJobList: () => null },
    "@/lib/job-grouping": { groupJobs: (items: unknown[]) => items },
    "@/lib/scraper-grouping": { groupScraperUrlsByPortal: () => [] },
    "@/components/Pagination": { Pagination: () => null },
  }).default;
  return { home, metadata, inboxJobs, jobs, reads, suspense, jobQuery: () => jobQuery, inboxJobQuery: () => inboxJobQuery, categoryQuery: () => categoryQuery };
}

describe("Dashboard loading", () => {
  test("loading covers pending sidebar data, then keeps the sidebar available while offers load", async (t) => {
    const context = fixture();
    t.after(() => { context.metadata.resolve([]); context.inboxJobs.resolve([]); context.jobs.resolve([]); });
    let shell: Element | undefined;
    const response = context.home({ searchParams: Promise.resolve({ category: "react" }) });
    void response.then(result => { shell = result; });
    await setImmediate();
    assert.ok(shell, "Home must return a loading boundary before sidebar data resolves");
    assert.equal(shell.type, context.suspense);
    assert.ok(shell.props.fallback);
    assert.deepEqual(context.reads, []);

    let dashboardReady = false;
    const pendingDashboard = render(shell.props.children as Element).then(result => { dashboardReady = true; return result; });
    await setImmediate();
    assert.equal(dashboardReady, false);
    assert.deepEqual(context.reads, ["categories", "inboxJobs", "preferences", "sources"]);
    const now = new Date("2026-12-15T10:00:00.000Z");
    context.metadata.resolve([{ id: "react-id", slug: "react", name: "React", keywords: [], excluded: [] }]);
    context.inboxJobs.resolve([
      {
        id: "job-1",
        title: "React Developer",
        company: "Acme Corp",
        url: "https://justjoin.it/offers/acme-react",
        source: "JustJoinIT",
        createdAt: now,
        updatedAt: now,
        categories: [{ id: "react-id" }],
      },
    ]);
    const dashboard = await pendingDashboard;
    assert.equal(dashboard.type, "div");
    assert.deepEqual(JSON.parse(JSON.stringify(context.jobQuery())).where, { categories: { some: { id: "react-id" } }, applicationStatus: "INBOX", expiredAt: null });
    assert.deepEqual(JSON.parse(JSON.stringify(context.inboxJobQuery())).where, { applicationStatus: "INBOX", expiredAt: null, categories: { some: {} } });
    assert.equal((context.categoryQuery() as Record<string, unknown>).include, undefined);
    const offersBoundary = findBoundary(dashboard, context.suspense);
    assert.ok(offersBoundary?.props.fallback);

    let offersReady = false;
    const pendingOffers = render(offersBoundary.props.children as Element).then(result => { offersReady = true; return result; });
    await setImmediate();
    assert.equal(offersReady, false);
    context.jobs.resolve([]);
    const emptyList = await pendingOffers;
    assert.equal(offersReady, true);
    assert.equal((emptyList.props.children as Element[])[0].props.children, "No jobs found");
  });

  test("category navigation resets the dashboard boundary, including a category named all", async () => {
    const { home, reads } = fixture();
    const all = await home({ searchParams: Promise.resolve({}) });
    const react = await home({ searchParams: Promise.resolve({ category: "react" }) });
    const vue = await home({ searchParams: Promise.resolve({ category: "vue" }) });
    const categoryAll = await home({ searchParams: Promise.resolve({ category: "all" }) });
    assert.notEqual(react.key, vue.key);
    assert.notEqual(all.key, react.key);
    assert.notEqual(all.key, categoryAll.key);
    assert.deepEqual(reads, []);
  });

  test("the unfiltered dashboard also excludes archived offers before grouping related roles", async () => {
    const context = fixture();
    const shell = await context.home({ searchParams: Promise.resolve({}) });
    const pending = render(shell.props.children as Element);
    context.metadata.resolve([]);
    context.inboxJobs.resolve([]);
    await pending;
    context.jobs.resolve([]);
    assert.deepEqual(JSON.parse(JSON.stringify(context.jobQuery())).where, { applicationStatus: "INBOX", expiredAt: null });
  });

  test("status filtering passes applicationStatus to Prisma job query", async () => {
    for (const [status, expected] of [
      ["applied", { applicationStatus: "APPLIED" }],
      ["rejected", { applicationStatus: "REJECTED" }],
      ["all", { expiredAt: null }],
      ["inbox", { applicationStatus: "INBOX", expiredAt: null }],
    ] as const) {
      const context = fixture();
      const shell = await context.home({ searchParams: Promise.resolve({ status }) });
      const pending = render(shell.props.children as Element);
      context.metadata.resolve([]);
      context.inboxJobs.resolve([]);
      await pending;
      context.jobs.resolve([]);
      assert.deepEqual(JSON.parse(JSON.stringify(context.jobQuery())).where, expected);
    }
  });
});
