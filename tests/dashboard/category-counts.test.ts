import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { loadSource } from "../helpers.ts";

type Element = {
  type: unknown;
  key?: unknown;
  props: Record<string, unknown>;
};

const jsx = (type: unknown, props: Record<string, unknown>, key?: unknown): Element => ({ type, key, props });

function createPageFixture(
  categories: Array<{ id: string; slug: string; name: string; keywords: string[]; excluded: string[] }>,
  inboxJobs: Array<{
    id: string;
    title: string;
    company: string | null;
    url: string;
    source: string;
    createdAt: Date;
    updatedAt: Date;
    categories: Array<{ id: string }>;
  }>,
) {
  let capturedCategoryQuery: Record<string, unknown> | undefined;
  let capturedInboxQuery: Record<string, unknown> | undefined;
  const realJobGrouping = loadSource<typeof import("../../src/lib/job-grouping")>("src/lib/job-grouping.ts", {});
  const noop = () => null;
  const icons = new Proxy({}, { get: () => noop });

  const pageModule = loadSource<{ default: (props: { searchParams: Promise<Record<string, string | undefined>> }) => Promise<Element> }>(
    "src/app/page.tsx",
    {
      "@/lib/auth": { isAuthenticated: async () => true },
      "next/link": ({ href, children, ...rest }: Record<string, unknown>) => jsx("a", { href, children, ...rest }),
      "@/components/ui/button": { Button: noop },
      "@/lib/prisma": {
        prisma: {
          category: {
            findMany: async (args: Record<string, unknown>) => {
              capturedCategoryQuery = args;
              return categories;
            },
          },
          workPreference: { findMany: async () => [] },
          scraperUrl: { findMany: async () => [] },
          cvVersion: { findMany: async () => [] },
          job: {
            findMany: async (args: Record<string, unknown>) => {
              const select = args.select as Record<string, unknown> | undefined;
              const include = args.include as Record<string, unknown> | undefined;
              if (select?.categories) {
                capturedInboxQuery = args;
                return inboxJobs;
              }
              if (include?.categories) {
                return [];
              }
              throw new Error(`Unexpected prisma.job.findMany query shape: ${JSON.stringify(args)}`);
            },
          },
        },
      },
      "lucide-react": icons,
      "@/lib/scraper-grouping": { groupScraperUrlsByPortal: () => [], extractQueryLabel: () => "" },
      "@/components/RunScraperButton": { RunScraperButton: noop },
      react: { Suspense: "Suspense" },
      "@/components/DashboardSkeleton": { DashboardSkeleton: noop, JobListSkeleton: noop },
      "@/components/DashboardSearch": { DashboardSearch: noop },
      "@/components/DashboardFilters": { DashboardFilters: noop },
      "@/lib/dashboard-search": {
        buildDashboardUrl: (params: Record<string, string>) => `/?${new URLSearchParams(params).toString()}`,
        buildJobSearchWhere: () => ({}),
        normalizeSearchQuery: (q?: string) => q ?? "",
        normalizeFilterParam: (v?: string) => v ?? "",
        normalizeSalaryFilter: () => false,
        normalizeSortOption: () => "default",
        normalizeSortForStatus: (sort: string) => sort,
        collectAvailableSources: () => [],
        filterGroupedJobs: (items: unknown[]) => items,
        sortGroupedJobs: (items: unknown[]) => items,
      },
      "@/components/JobCard": { JobCard: noop },
      "@/components/BulkJobList": { BulkJobList: noop },
      "@/components/Pagination": { Pagination: noop },
      "@/lib/job-grouping": realJobGrouping,
      "@/lib/cv-hash": { computeComparedCvHash: () => "", computeWorkPreferencesHash: () => "" },
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    },
  );

  return {
    home: pageModule.default,
    categoryQuery: () => capturedCategoryQuery,
    inboxQuery: () => capturedInboxQuery,
  };
}

function collectElements(node: unknown, predicate: (el: Element) => boolean, result: Element[] = []): Element[] {
  if (!node || typeof node !== "object") return result;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, result);
    return result;
  }
  const el = node as Element;
  if (el.props) {
    if (predicate(el)) result.push(el);
    if ("children" in el.props) collectElements(el.props.children, predicate, result);
  }
  return result;
}

function getText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return getText((node as Element).props.children);
  }
  return "";
}

describe("Sidebar category inbox counts", () => {
  test("fetches active INBOX jobs once, partitions multi-category offers, and labels badges as inbox counts", async () => {
    const now = new Date("2026-12-15T10:00:00.000Z");
    const earlier = new Date("2026-12-15T09:00:00.000Z");

    const categories = [
      {
        id: "cat-multi-portal",
        slug: "node-backend",
        name: "Node.js Backend",
        keywords: ["node.js + backend"],
        excluded: [],
      },
      {
        id: "cat-variants",
        slug: "react-frontend",
        name: "React Frontend",
        keywords: ["react + frontend"],
        excluded: [],
      },
      {
        id: "cat-empty",
        slug: "vue-frontend",
        name: "Vue.js Frontend",
        keywords: [],
        excluded: [],
      },
    ];

    const inboxJobs = [
      // Same offer posted on 3 portals in Node.js Backend -> grouped into 1
      {
        id: "j1",
        title: "Senior Node.js Developer",
        company: "Acme Corp",
        url: "https://justjoin.it/offers/acme-node",
        source: "JustJoinIT",
        createdAt: now,
        updatedAt: now,
        categories: [{ id: "cat-multi-portal" }],
      },
      {
        id: "j2",
        title: "Senior Node.js Developer",
        company: "Acme Corp",
        url: "https://pracuj.pl/praca/acme-node,oferta,1",
        source: "Pracuj.pl",
        createdAt: earlier,
        updatedAt: earlier,
        categories: [{ id: "cat-multi-portal" }],
      },
      {
        id: "j3",
        title: "Senior Node.js Developer",
        company: "Acme Corp Sp. z o.o.",
        url: "https://nofluffjobs.com/pl/job/acme-node",
        source: "NoFluffJobs",
        createdAt: earlier,
        updatedAt: earlier,
        categories: [{ id: "cat-multi-portal" }],
      },
      // Two Level-B variants in React Frontend -> grouped into 1
      {
        id: "r1",
        title: "Frontend Developer",
        company: "Beta Studio",
        url: "https://justjoin.it/offers/beta-fe-1",
        source: "JustJoinIT",
        createdAt: now,
        updatedAt: now,
        categories: [{ id: "cat-variants" }],
      },
      {
        id: "r2",
        title: "Frontend Developer (React)",
        company: "Beta Studio",
        url: "https://theprotocol.it/praca/beta-fe-2",
        source: "Theprotocol.it",
        createdAt: earlier,
        updatedAt: earlier,
        categories: [{ id: "cat-variants" }],
      },
      // One multi-category offer belonging to BOTH Node.js Backend and React Frontend
      {
        id: "shared-1",
        title: "TypeScript Platform Engineer",
        company: "Gamma Labs",
        url: "https://justjoin.it/offers/gamma-ts",
        source: "JustJoinIT",
        createdAt: now,
        updatedAt: now,
        categories: [{ id: "cat-multi-portal" }, { id: "cat-variants" }],
      },
    ];

    const { home, categoryQuery, inboxQuery } = createPageFixture(categories, inboxJobs);
    const shell = await home({ searchParams: Promise.resolve({}) });
    const dashboardComponent = shell.props.children as Element;
    const dashboardTree = await (dashboardComponent.type as (p: Record<string, unknown>) => Promise<Element>)(dashboardComponent.props);

    const catArgs = categoryQuery() as Record<string, unknown>;
    assert.equal(catArgs.include, undefined);

    const inboxArgs = inboxQuery() as { where: unknown; orderBy?: unknown; select: Record<string, unknown> };
    assert.deepEqual(JSON.parse(JSON.stringify(inboxArgs.where)), {
      applicationStatus: "INBOX",
      expiredAt: null,
      categories: { some: {} },
    });
    assert.equal(inboxArgs.orderBy, undefined);
    assert.ok(inboxArgs.select.categories);

    const categoryLinks = collectElements(
      dashboardTree,
      (el) =>
        typeof el.props.href === "string" &&
        ["node-backend", "react-frontend", "vue-frontend"].some((slug) =>
          (el.props.href as string).includes(`category=${slug}`),
        ),
    );

    const countsByCategory = Object.fromEntries(
      categoryLinks.map((link) => {
        const spans = collectElements(link, (el) => el.type === "span");
        const name = getText(spans[0]);
        const badgeChildren = spans[1].props.children;
        const count = Array.isArray(badgeChildren) ? String(badgeChildren[0]) : getText(spans[1]);
        assert.match(getText(spans[2]), /grouped Inbox offer/);
        assert.match(String(spans[1].props.title), /Inbox offer/);
        return [name, count];
      }),
    );

    assert.deepEqual(countsByCategory, {
      "Node.js Backend": "2",
      "React Frontend": "2",
      "Vue.js Frontend": "0",
    });

    const inboxLabels = collectElements(dashboardTree, (el) => getText(el) === "Inbox counts");
    assert.ok(inboxLabels.length >= 1);
  });
});
