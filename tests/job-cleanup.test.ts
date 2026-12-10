import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { loadSource } from "./helpers.ts";

const require = createRequire(import.meta.url);
const react = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
const { load } = require("cheerio") as typeof import("cheerio");

const cleanupLib = loadSource<typeof import("../src/lib/job-cleanup.ts")>(
  "src/lib/job-cleanup.ts",
  {}
);

describe("Job Cleanup", () => {
  test("validateCleanupRules enforces valid per-status days and disallows INBOX/SAVED/APPLIED", () => {
    assert.equal(cleanupLib.validateCleanupRules([]).ok, false);
    assert.equal(
      cleanupLib.validateCleanupRules([{ status: "EXPIRED", olderThanDays: 0 }]).ok,
      false
    );
    assert.equal(
      cleanupLib.validateCleanupRules([{ status: "REJECTED", olderThanDays: 1.5 }]).ok,
      false
    );
    for (const forbidden of ["INBOX", "SAVED", "APPLIED"] as const) {
      assert.equal(
        cleanupLib.validateCleanupRules([
          { status: forbidden as unknown as "EXPIRED", olderThanDays: 30 },
        ]).ok,
        false
      );
    }

    const now = Date.UTC(2026, 11, 31);
    const valid = cleanupLib.validateCleanupRules(
      [
        { status: "EXPIRED", olderThanDays: 14 },
        { status: "REJECTED", olderThanDays: 30 },
        { status: "EXPIRED", olderThanDays: 7 },
      ],
      now
    );
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.data.length, 2);
      assert.equal(valid.data[0].status, "EXPIRED");
      assert.equal(valid.data[0].cutoff.toISOString(), "2026-12-17T00:00:00.000Z");
      assert.equal(valid.data[1].status, "REJECTED");
      assert.equal(valid.data[1].cutoff.toISOString(), "2026-12-01T00:00:00.000Z");
    }
  });

  test("parseRetentionDays rejects partial or non-digit numeric inputs", () => {
    assert.equal(cleanupLib.parseRetentionDays(undefined, 14), 14);
    assert.equal(cleanupLib.parseRetentionDays("  ", 30), 30);
    assert.equal(cleanupLib.parseRetentionDays(" 14 ", 30), 14);
    assert.throws(() => cleanupLib.parseRetentionDays("30oops", 30));
    assert.throws(() => cleanupLib.parseRetentionDays("1e3", 30));
    assert.throws(() => cleanupLib.parseRetentionDays("-5", 30));
  });

  test("getCleanupPreview counts matching offers using per-status cutoffs", async () => {
    const now = Date.UTC(2026, 11, 31);
    const seenCutoffs: Record<string, string> = {};
    const preview = await cleanupLib.getCleanupPreview(
      {
        count: async ({ where }) => {
          seenCutoffs[where.applicationStatus] =
            where.applicationStatus === "EXPIRED"
              ? where.OR[0].expiredAt.lt.toISOString()
              : where.rejectedAt.lt.toISOString();
          if (where.applicationStatus === "EXPIRED") return 12;
          if (where.applicationStatus === "REJECTED") return 7;
          return 0;
        },
      },
      [
        { status: "EXPIRED", olderThanDays: 14 },
        { status: "REJECTED", olderThanDays: 30 },
      ],
      now
    );

    assert.equal(preview.total, 19);
    assert.deepEqual(JSON.parse(JSON.stringify(preview.byStatus)), {
      EXPIRED: 12,
      REJECTED: 7,
    });
    assert.deepEqual(seenCutoffs, {
      EXPIRED: "2026-12-17T00:00:00.000Z",
      REJECTED: "2026-12-01T00:00:00.000Z",
    });
  });

  test("cleanupOldJobs deletes matching offers using OR per-status cutoffs", async () => {
    let capturedWhere: Record<string, unknown> | undefined;
    const now = Date.UTC(2026, 11, 31);
    const result = await cleanupLib.cleanupOldJobs(
      {
        deleteMany: async ({ where }) => {
          capturedWhere = where;
          return { count: 19 };
        },
      },
      [
        { status: "EXPIRED", olderThanDays: 14 },
        { status: "REJECTED", olderThanDays: 30 },
      ],
      now
    );

    assert.equal(result.deletedCount, 19);
    assert.deepEqual(JSON.parse(JSON.stringify(capturedWhere)), {
      OR: [
        {
          applicationStatus: "EXPIRED",
          OR: [
            { expiredAt: { lt: "2026-12-17T00:00:00.000Z" } },
            { expiredAt: null, createdAt: { lt: "2026-12-17T00:00:00.000Z" } },
          ],
        },
        {
          applicationStatus: "REJECTED",
          rejectedAt: { lt: "2026-12-01T00:00:00.000Z" },
        },
      ],
    });
  });

  test("CleanupManager renders per-status retention rules and summary counts", () => {
    const { CleanupManager } = loadSource<
      typeof import("../src/components/CleanupManager.tsx")
    >("src/components/CleanupManager.tsx", {
      react: {
        useState: (initial: unknown) => [
          typeof initial === "function" ? (initial as () => unknown)() : initial,
          () => {},
        ],
        useTransition: () => [false, (fn: () => void) => fn()],
      },
      "@/app/actions/cleanup": {
        runJobCleanup: async () => ({ ok: true, deletedCount: 0 }),
      },
      "@/lib/job-cleanup": cleanupLib,
      "@/components/ui/button": {
        Button: (props: Record<string, unknown>) => react.createElement("button", props),
      },
      "@/lib/utils": {
        cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
      },
      "lucide-react": require("lucide-react"),
      "react/jsx-runtime": require("react/jsx-runtime"),
    });

    const html = renderToStaticMarkup(
      react.createElement(CleanupManager, {
        initialMatrix: {
          EXPIRED: { 7: 15, 14: 12, 30: 8 },
          REJECTED: { 7: 10, 14: 9, 30: 7 },
        },
      })
    );
    const $ = load(html);
    assert.match($.root().text(), /19 old job offers ready to clean up/);
    assert.match($.root().text(), /12 Expired \(>14d\) • 7 Rejected \(>30d\)/);
    assert.match($.root().text(), /Clean up 19 offers/);
    assert.match($.root().text(), /7 days/);
    assert.doesNotMatch($.root().text(), /60 days/);
    assert.doesNotMatch($.root().text(), /90 days/);
  });
});
