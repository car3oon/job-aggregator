import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { loadSource } from "../helpers.ts";

const require = createRequire(import.meta.url);
const react = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
const { load } = require("cheerio") as typeof import("cheerio");

type DashboardSearchLib = typeof import("../../src/lib/dashboard-search.ts");
const searchLib = loadSource<DashboardSearchLib>("src/lib/dashboard-search.ts", {});

describe("Dashboard Search", () => {
  test("buildDashboardUrl preserves search query with category, status, and page", () => {
    const { buildDashboardUrl, normalizeSearchQuery } = searchLib;

    assert.equal(normalizeSearchQuery("  React   "), "React");
    assert.equal(normalizeSearchQuery("   "), "");
    assert.equal(
      buildDashboardUrl({ category: "frontend", status: "saved", q: "React & TS", page: 2 }),
      "/?category=frontend&status=saved&q=React%20%26%20TS&page=2"
    );
    assert.equal(
      buildDashboardUrl({ status: "inbox", q: "   ", page: 1 }),
      "/"
    );
    assert.equal(
      buildDashboardUrl({ q: "Acme", status: "applied" }),
      "/?status=applied&q=Acme"
    );
  });

  test("Dashboard passes case-insensitive OR search filter to Prisma when q is set", async () => {
    let capturedWhere: Record<string, unknown> | undefined;
    const jsx = (type: unknown, props: Record<string, unknown>, key?: string) => ({
      type,
      props,
      key,
    });

    const home = loadSource<{
      default: (input: {
        searchParams: Promise<{ category?: string; status?: string; page?: string; q?: string }>;
      }) => Promise<{ props: { children: { type: (p: unknown) => Promise<unknown>; props: unknown } } }>;
    }>("src/app/page.tsx", {
      "@/lib/auth": { isAuthenticated: async () => true },
      "@/lib/prisma": {
        prisma: {
          category: { findMany: async () => [] },
          workPreference: { findMany: async () => [] },
          scraperUrl: { findMany: async () => [] },
          cvVersion: { findMany: async () => [] },
          job: {
            findMany: async (args: {
              where: Record<string, unknown>;
              select?: Record<string, unknown>;
              include?: Record<string, unknown>;
            }) => {
              if (args.select?.categories) {
                return [];
              }
              if (args.include?.categories) {
                capturedWhere = args.where;
                return [];
              }
              throw new Error(`Unexpected prisma.job.findMany query shape: ${JSON.stringify(args)}`);
            },
          },
        },
      },
      "@/lib/cv-hash": {
        computeComparedCvHash: () => null,
        computeWorkPreferencesHash: () => "pref-hash",
      },
      react: { Suspense: ({ children }: { children: unknown }) => children },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "next/link": () => {},
      "lucide-react": {},
      "@/components/ui/button": {},
      "@/components/RunScraperButton": {},
      "@/components/DashboardSkeleton": { DashboardSkeleton: () => null, JobListSkeleton: () => null },
      "@/components/DashboardSearch": { DashboardSearch: () => null },
      "@/components/DashboardFilters": { DashboardFilters: () => null },
      "@/lib/dashboard-search": searchLib,
      "@/components/JobCard": { JobCard: () => null },
      "@/components/BulkJobList": { BulkJobList: () => null },
      "@/lib/job-grouping": { groupJobs: (items: unknown[]) => items },
      "@/lib/scraper-grouping": { groupScraperUrlsByPortal: () => [] },
      "@/components/Pagination": { Pagination: () => null },
    }).default;

    const shell = await home({
      searchParams: Promise.resolve({ q: "  TypeScript  ", status: "saved" }),
    });
    await shell.props.children.type(shell.props.children.props);

    assert.ok(capturedWhere);
    assert.equal(capturedWhere.applicationStatus, "SAVED");
    assert.equal(
      JSON.stringify(capturedWhere.OR),
      JSON.stringify([
        { title: { contains: "TypeScript", mode: "insensitive" } },
        { company: { contains: "TypeScript", mode: "insensitive" } },
        { source: { contains: "TypeScript", mode: "insensitive" } },
        { description: { contains: "TypeScript", mode: "insensitive" } },
      ])
    );
  });

  test("DashboardSearch renders initial query and clear button only when non-empty", () => {
    const { DashboardSearch } = loadSource<typeof import("../../src/components/DashboardSearch")>(
      "src/components/DashboardSearch.tsx",
      {
        react: {
          useEffect: () => {},
          useRef: (initial: unknown) => ({ current: initial }),
          useState: (initial: unknown) => [initial, () => {}],
        },
        "next/navigation": {
          useRouter: () => ({ push: () => {}, replace: () => {} }),
        },
        "lucide-react": require("lucide-react"),
        "@/lib/dashboard-search": searchLib,
        "@/components/ui/input": {
          Input: (props: Record<string, unknown>) => react.createElement("input", props),
        },
        "react/jsx-runtime": require("react/jsx-runtime"),
      }
    );

    const emptyHtml = renderToStaticMarkup(
      react.createElement(DashboardSearch, { initialQuery: "", currentStatus: "inbox" })
    );
    const $empty = load(emptyHtml);
    assert.equal($empty("input[type='search']").attr("value"), "");
    assert.equal($empty("button[aria-label='Clear search']").length, 0);

    const filledHtml = renderToStaticMarkup(
      react.createElement(DashboardSearch, { initialQuery: "React", currentStatus: "inbox" })
    );
    const $filled = load(filledHtml);
    assert.equal($filled("input[type='search']").attr("value"), "React");
    assert.equal($filled("button[aria-label='Clear search']").length, 1);
  });

  test("normalizeSearchQuery and buildDashboardUrl handle supplementary Unicode and lone surrogates safely", () => {
    const { buildDashboardUrl, MAX_DASHBOARD_SEARCH_LENGTH, normalizeSearchQuery } = searchLib;

    const boundaryEmoji = `${"a".repeat(MAX_DASHBOARD_SEARCH_LENGTH - 1)}🚀`;
    assert.equal(normalizeSearchQuery(boundaryEmoji), boundaryEmoji);
    assert.doesNotThrow(() => buildDashboardUrl({ q: boundaryEmoji }));

    const manyEmojis = "🚀".repeat(MAX_DASHBOARD_SEARCH_LENGTH + 5);
    const normalizedEmojis = normalizeSearchQuery(manyEmojis);
    assert.equal(Array.from(normalizedEmojis).length, MAX_DASHBOARD_SEARCH_LENGTH);
    assert.doesNotThrow(() => buildDashboardUrl({ q: normalizedEmojis }));

    const withLoneSurrogates = "react\uD800dev\uDFFF";
    assert.equal(normalizeSearchQuery(withLoneSurrogates), "reactdev");
    assert.equal(buildDashboardUrl({ q: withLoneSurrogates }), "/?q=reactdev");
  });

  test("DashboardSearch syncs external non-empty query changes when unfocused without clobbering focused typing", () => {
    const states: unknown[] = [];
    let stateIndex = 0;

    const { DashboardSearch } = loadSource<typeof import("../../src/components/DashboardSearch")>(
      "src/components/DashboardSearch.tsx",
      {
        react: {
          useEffect: () => {},
          useRef: (initial: unknown) => ({ current: initial }),
          useState: (initial: unknown) => {
            const idx = stateIndex++;
            if (!(idx in states)) {
              states[idx] = initial;
            }
            const setState = (next: unknown) => {
              states[idx] = typeof next === "function" ? (next as (prev: unknown) => unknown)(states[idx]) : next;
            };
            return [states[idx], setState];
          },
        },
        "next/navigation": {
          useRouter: () => ({ push: () => {}, replace: () => {} }),
        },
        "lucide-react": require("lucide-react"),
        "@/lib/dashboard-search": searchLib,
        "@/components/ui/input": {
          Input: (props: Record<string, unknown>) => react.createElement("input", props),
        },
        "react/jsx-runtime": require("react/jsx-runtime"),
      }
    );

    const renderComponent = (initialQuery: string) => {
      let element: unknown;
      for (let i = 0; i < 4; i++) {
        stateIndex = 0;
        const snapshot = [...states];
        element = DashboardSearch({ initialQuery, currentStatus: "inbox" });
        if (JSON.stringify(snapshot) === JSON.stringify(states)) break;
      }
      return element as { props: { children: Array<{ props?: Record<string, unknown> }> } };
    };

    const getInputProps = (tree: { props: { children: Array<{ props?: Record<string, unknown> }> } }) =>
      tree.props.children[1].props as {
        value: string;
        onChange: (e: { target: { value: string } }) => void;
        onFocus: () => void;
        onBlur: () => void;
      };

    // Initial render
    let inputProps = getInputProps(renderComponent("Vue"));
    assert.equal(inputProps.value, "Vue");

    // Focus and type "React"
    inputProps.onFocus();
    inputProps.onChange({ target: { value: "React" } });

    // Stale server initialQuery ("Rea") arrives while still focused -> must not clobber "React"
    inputProps = getInputProps(renderComponent("Rea"));
    assert.equal(inputProps.value, "React");

    // Blur and navigate back/forward to a different non-empty query ("Angular") -> must sync
    inputProps.onBlur();
    inputProps = getInputProps(renderComponent("Angular"));
    assert.equal(inputProps.value, "Angular");
  });
});
