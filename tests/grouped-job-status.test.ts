import assert from "node:assert/strict";
import { test } from "node:test";
import * as jobGrouping from "../src/lib/job-grouping.ts";
import { loadSource } from "./helpers.ts";

type Status = "INBOX" | "SAVED" | "APPLIED" | "REJECTED" | "EXPIRED";

test("updates every exact-group row atomically with shared appliedAt and expiredAt", async () => {
  const jobs = [
    {
      id: "justjoin",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend",
      createdAt: new Date("2026-11-18T12:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null,
      expiredAt: null as Date | null,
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
      expiredAt: null as Date | null,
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
      expiredAt: null as Date | null,
    },
  ];
  const calls: Array<{
    ids: string[];
    data: { applicationStatus: Status; appliedAt: Date | null; expiredAt: Date | null; rejectedAt: Date | null };
  }> = [];
  let transactionCount = 0;
  const transaction = {
    job: {
      findMany: async () => jobs,
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: { in: string[] } };
        data: { applicationStatus: Status; appliedAt: Date | null; expiredAt: Date | null; rejectedAt: Date | null };
      }) => {
        calls.push({ ids: where.id.in, data });
        return { count: where.id.in.length };
      },
    },
  };
  const { updateGroupedJobStatus } = loadSource<
    typeof import("../src/lib/grouped-job-status.ts")
  >("src/lib/grouped-job-status.ts", {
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
  });

  for (const status of ["REJECTED", "EXPIRED", "APPLIED", "SAVED", "INBOX"] as const) {
    const result = await updateGroupedJobStatus("justjoin", status);
    assert.equal(result.success, true);
    assert.equal(result.updatedCount, 2);
  }

  assert.equal(transactionCount, 5);
  assert.deepEqual(
    calls.map((call) => call.ids),
    [
      ["justjoin", "nofluff"],
      ["justjoin", "nofluff"],
      ["justjoin", "nofluff"],
      ["justjoin", "nofluff"],
      ["justjoin", "nofluff"],
    ]
  );
  assert.deepEqual(
    calls.map((call) => call.data.applicationStatus),
    ["REJECTED", "EXPIRED", "APPLIED", "SAVED", "INBOX"]
  );
  assert.ok(calls[0].data.rejectedAt instanceof Date);
  assert.ok(calls[1].data.expiredAt instanceof Date);
  assert.equal(calls[1].data.appliedAt, null);
  assert.equal(calls[1].data.rejectedAt, null);
  assert.ok(calls[2].data.appliedAt instanceof Date);
  assert.equal(calls[2].data.expiredAt, null);
  assert.equal(calls[2].data.rejectedAt, null);
  assert.equal(calls[0].data.expiredAt, null);
  assert.equal(calls[3].data.expiredAt, null);
  assert.equal(calls[3].data.rejectedAt, null);
  assert.equal(calls[4].data.expiredAt, null);
});

test("expiring a group with an APPLIED row preserves APPLIED status and appliedAt", async () => {
  const appliedDate = new Date("2026-11-19T10:00:00Z");
  const jobs = [
    {
      id: "justjoin",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend",
      createdAt: new Date("2026-11-18T12:00:00Z"),
      applicationStatus: "SAVED" as Status,
      appliedAt: null,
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
      appliedAt: appliedDate,
      expiredAt: null as Date | null,
    },
  ];
  let lastData: { applicationStatus: Status; appliedAt: Date | null; expiredAt: Date | null } | undefined;
  const transaction = {
    job: {
      findMany: async () => jobs,
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: { in: string[] } };
        data: { applicationStatus: Status; appliedAt: Date | null; expiredAt: Date | null; rejectedAt: Date | null };
      }) => {
        lastData = data;
        return { count: where.id.in.length };
      },
    },
  };
  const { updateGroupedJobStatus } = loadSource<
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

  const result = await updateGroupedJobStatus("justjoin", "EXPIRED");
  assert.equal(result.success, true);
  assert.equal(result.applicationStatus, "APPLIED");
  assert.equal(result.appliedAt?.getTime(), appliedDate.getTime());
  assert.equal(lastData?.applicationStatus, "APPLIED");
  assert.equal(lastData?.appliedAt?.getTime(), appliedDate.getTime());
  assert.ok(lastData?.expiredAt instanceof Date);
});
