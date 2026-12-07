import assert from "node:assert/strict";
import { test } from "node:test";
import * as jobGrouping from "../src/lib/job-grouping.ts";
import { loadSource } from "./helpers.ts";

type Status = "INBOX" | "SAVED" | "APPLIED" | "REJECTED";

test("updates every active exact-group row atomically with a shared appliedAt", async () => {
  const activeJobs = [
    {
      id: "justjoin",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend",
      createdAt: new Date("2026-11-18T12:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null,
    },
    {
      id: "nofluff",
      title: "Senior Frontend Engineer",
      company: "Acme LLC",
      source: "NoFluffJobs",
      url: "https://nofluffjobs.com/pl/job/acme-frontend",
      createdAt: new Date("2026-11-18T11:00:00Z"),
      applicationStatus: "SAVED" as Status,
      appliedAt: null,
    },
    {
      id: "related",
      title: "Senior Backend Engineer",
      company: "Acme",
      source: "Pracuj.pl",
      url: "https://www.pracuj.pl/praca/acme-backend,oferta,1234567",
      createdAt: new Date("2026-11-18T10:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null,
    },
  ];
  const calls: Array<{
    ids: string[];
    data: { applicationStatus: Status; appliedAt: Date | null };
  }> = [];
  let transactionCount = 0;
  const transaction = {
    job: {
      findMany: async ({ where }: { where: { expiredAt: null } }) => {
        assert.equal(JSON.stringify(where), JSON.stringify({ expiredAt: null }));
        return activeJobs;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: { in: string[] }; expiredAt: null };
        data: { applicationStatus: Status; appliedAt: Date | null };
      }) => {
        assert.deepEqual(where.expiredAt, null);
        calls.push({ ids: where.id.in, data });
        return { count: where.id.in.length };
      },
    },
  };
  const { updateGroupedJobStatus } = loadSource<
    typeof import("../src/lib/grouped-job-status.ts")
  >(
    "src/lib/grouped-job-status.ts",
    {
      "@/lib/prisma": {
        prisma: {
          $transaction: async <T>(
            callback: (client: typeof transaction) => Promise<T>
          ) => {
            transactionCount++;
            return callback(transaction);
          },
        },
      },
      "@/lib/job-grouping": jobGrouping,
    }
  );

  for (const status of ["REJECTED", "APPLIED", "SAVED", "INBOX"] as const) {
    const result = await updateGroupedJobStatus("justjoin", status);
    assert.equal(result.success, true);
    assert.equal(result.updatedCount, 2);
  }

  assert.equal(transactionCount, 4);
  assert.deepEqual(calls.map(call => call.ids), [
    ["justjoin", "nofluff"],
    ["justjoin", "nofluff"],
    ["justjoin", "nofluff"],
    ["justjoin", "nofluff"],
  ]);
  assert.deepEqual(
    calls.map(call => call.data.applicationStatus),
    ["REJECTED", "APPLIED", "SAVED", "INBOX"]
  );
  assert.ok(calls[1].data.appliedAt instanceof Date);
  assert.equal(calls[0].data.appliedAt, null);
  assert.equal(calls[2].data.appliedAt, null);
  assert.equal(calls[3].data.appliedAt, null);
});

test("setGroupedJobExpired keeps mixed APPLIED/SAVED group consistent in APPLIED, moves unapplied groups to REJECTED, and restores expiredAt", async () => {
  const rows = [
    {
      id: "justjoin",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend",
      createdAt: new Date("2026-11-18T12:00:00Z"),
      applicationStatus: "SAVED" as Status,
      appliedAt: null as Date | null,
      expiredAt: null as Date | null,
    },
    {
      id: "nofluff",
      title: "Senior Frontend Engineer",
      company: "Acme LLC",
      source: "NoFluffJobs",
      url: "https://nofluffjobs.com/pl/job/acme-frontend",
      createdAt: new Date("2026-11-18T11:00:00Z"),
      applicationStatus: "APPLIED" as Status,
      appliedAt: new Date("2026-11-19T10:00:00Z"),
      expiredAt: null as Date | null,
    },
    {
      id: "other-saved",
      title: "Backend Engineer",
      company: "Beta",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/beta-backend",
      createdAt: new Date("2026-11-18T10:00:00Z"),
      applicationStatus: "SAVED" as Status,
      appliedAt: null as Date | null,
      expiredAt: null as Date | null,
    },
  ];

  const transaction = {
    job: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        rows.find((row) => row.id === where.id) ?? null,
      findMany: async () => rows,
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: { in: string[] } };
        data: { expiredAt: Date | null; applicationStatus?: Status; appliedAt?: Date | null };
      }) => {
        let count = 0;
        for (const row of rows) {
          if (!where.id.in.includes(row.id)) continue;
          row.expiredAt = data.expiredAt;
          if (data.applicationStatus) row.applicationStatus = data.applicationStatus;
          if ("appliedAt" in data) row.appliedAt = data.appliedAt ?? null;
          count++;
        }
        return { count };
      },
    },
  };

  const { setGroupedJobExpired } = loadSource<
    typeof import("../src/lib/grouped-job-status.ts")
  >("src/lib/grouped-job-status.ts", {
    "@/lib/prisma": {
      prisma: {
        $transaction: async <T>(callback: (client: typeof transaction) => Promise<T>) =>
          callback(transaction),
      },
    },
    "@/lib/job-grouping": jobGrouping,
  });

  // Mixed SAVED + APPLIED group: both rows stay together as APPLIED so the offer is not split across tabs.
  const mixedExpired = await setGroupedJobExpired("justjoin", true);
  assert.equal(mixedExpired.success, true);
  assert.equal(mixedExpired.updatedCount, 2);
  assert.equal(mixedExpired.applicationStatus, "APPLIED");
  assert.ok(rows[0].expiredAt instanceof Date);
  assert.equal(rows[0].applicationStatus, "APPLIED");
  assert.ok(rows[0].appliedAt instanceof Date);
  assert.ok(rows[1].expiredAt instanceof Date);
  assert.equal(rows[1].applicationStatus, "APPLIED");
  assert.ok(rows[1].appliedAt instanceof Date);

  // Unapplied SAVED offer moves to REJECTED on expiration.
  const unappliedExpired = await setGroupedJobExpired("other-saved", true);
  assert.equal(unappliedExpired.success, true);
  assert.equal(unappliedExpired.updatedCount, 1);
  assert.equal(unappliedExpired.applicationStatus, "REJECTED");
  assert.equal(rows[2].applicationStatus, "REJECTED");
  assert.equal(rows[2].appliedAt, null);

  const restoredResult = await setGroupedJobExpired("justjoin", false);
  assert.equal(restoredResult.success, true);
  assert.equal(restoredResult.updatedCount, 2);
  assert.equal(rows[0].expiredAt, null);
  assert.equal(rows[1].expiredAt, null);
});
