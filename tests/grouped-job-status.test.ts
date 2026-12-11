import assert from "node:assert/strict";
import { test } from "node:test";
import * as jobGrouping from "../src/lib/job-grouping.ts";
import { loadSource } from "./helpers.ts";

const appliedDate = loadSource<typeof import("../src/lib/applied-date.ts")>(
  "src/lib/applied-date.ts",
  {}
);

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
      findUnique: async ({ where }: { where: { id: string } }) =>
        jobs.find((job) => job.id === where.id) ?? null,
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
    "@/lib/applied-date": appliedDate,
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
      findUnique: async ({ where }: { where: { id: string } }) =>
        jobs.find((job) => job.id === where.id) ?? null,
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
    "@/lib/applied-date": appliedDate,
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

test("old expired listing on the same portal does not prevent rejecting all active providers in a group", async () => {
  const rows = [
    {
      id: "justjoin-active",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend-new",
      createdAt: new Date("2026-12-01T12:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null,
      expiredAt: null as Date | null,
    },
    {
      id: "nofluff-active",
      title: "Senior Frontend Engineer",
      company: "Acme LLC",
      source: "NoFluffJobs",
      url: "https://nofluffjobs.com/pl/job/acme-frontend",
      createdAt: new Date("2026-12-01T11:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null,
      expiredAt: null as Date | null,
    },
    {
      id: "justjoin-old-expired",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend-old",
      createdAt: new Date("2026-10-01T12:00:00Z"),
      applicationStatus: "EXPIRED" as Status,
      appliedAt: null,
      expiredAt: new Date("2026-10-15T12:00:00Z"),
    },
  ];
  let updatedIds: string[] = [];
  let capturedWhere: unknown;
  const transaction = {
    job: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        rows.find((row) => row.id === where.id) ?? null,
      findMany: async ({ where }: { where?: unknown }) => {
        capturedWhere = where;
        return rows.slice(0, 2);
      },
      updateMany: async ({
        where,
      }: {
        where: { id: { in: string[] } };
      }) => {
        updatedIds = where.id.in;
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
    "@/lib/applied-date": appliedDate,
    "@/lib/job-grouping": jobGrouping,
  });

  const result = await updateGroupedJobStatus("justjoin-active", "REJECTED");
  assert.equal(result.success, true);
  assert.equal(result.updatedCount, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(capturedWhere)), {
    expiredAt: null,
    applicationStatus: { not: "EXPIRED" },
  });
  assert.deepEqual(updatedIds, ["justjoin-active", "nofluff-active"]);
});

test("moving a REJECTED group back to INBOX updates all REJECTED providers even if one has expiredAt set", async () => {
  const rows = [
    {
      id: "justjoin-rejected",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend",
      createdAt: new Date("2026-12-01T12:00:00Z"),
      applicationStatus: "REJECTED" as Status,
      appliedAt: null,
      expiredAt: null as Date | null,
    },
    {
      id: "nofluff-rejected-expired",
      title: "Senior Frontend Engineer",
      company: "Acme LLC",
      source: "NoFluffJobs",
      url: "https://nofluffjobs.com/pl/job/acme-frontend",
      createdAt: new Date("2026-12-01T11:00:00Z"),
      applicationStatus: "REJECTED" as Status,
      appliedAt: null,
      expiredAt: new Date("2026-12-05T12:00:00Z"),
    },
  ];
  let updatedIds: string[] = [];
  let capturedWhere: unknown;
  const transaction = {
    job: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        rows.find((row) => row.id === where.id) ?? null,
      findMany: async ({ where }: { where?: unknown }) => {
        capturedWhere = where;
        return rows;
      },
      updateMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        updatedIds = where.id.in;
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
    "@/lib/applied-date": appliedDate,
    "@/lib/job-grouping": jobGrouping,
  });

  const result = await updateGroupedJobStatus("justjoin-rejected", "INBOX");
  assert.equal(result.success, true);
  assert.equal(result.updatedCount, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(capturedWhere)), {
    OR: [
      { expiredAt: null, applicationStatus: { not: "EXPIRED" } },
      { applicationStatus: "REJECTED" },
    ],
  });
  assert.deepEqual(updatedIds, ["justjoin-rejected", "nofluff-rejected-expired"]);
});

test("buildGroupCandidateWhere excludes EXPIRED rows with null expiredAt and aligns expired INBOX/SAVED scope", async () => {
  const { buildGroupCandidateWhere, updateGroupedJobStatus } = loadSource<
    typeof import("../src/lib/grouped-job-status.ts")
  >("src/lib/grouped-job-status.ts", {
    "@/lib/prisma": {
      prisma: {
        $transaction: async <T>(callback: (client: unknown) => Promise<T>) =>
          callback({
            job: {
              findUnique: async ({ where }: { where: { id: string } }) =>
                rows.find((row) => row.id === where.id) ?? null,
              findMany: async ({ where }: { where?: unknown }) => {
                capturedWhere = where;
                return [rows[0], rows[2]];
              },
              updateMany: async ({ where }: { where: { id: { in: string[] } } }) => {
                updatedIds = where.id.in;
                return { count: where.id.in.length };
              },
            },
          }),
      },
    },
    "@/lib/applied-date": appliedDate,
    "@/lib/job-grouping": jobGrouping,
  });

  const rows = [
    {
      id: "justjoin-active",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend-new",
      createdAt: new Date("2026-12-01T12:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null,
      expiredAt: null as Date | null,
    },
    {
      id: "justjoin-expired-null-date",
      title: "Senior Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/acme-frontend-old",
      createdAt: new Date("2026-11-01T12:00:00Z"),
      applicationStatus: "EXPIRED" as Status,
      appliedAt: null,
      expiredAt: null as Date | null,
    },
    {
      id: "nofluff-active",
      title: "Senior Frontend Engineer",
      company: "Acme LLC",
      source: "NoFluffJobs",
      url: "https://nofluffjobs.com/pl/job/acme-frontend",
      createdAt: new Date("2026-12-01T11:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null,
      expiredAt: null as Date | null,
    },
  ];
  let updatedIds: string[] = [];
  let capturedWhere: unknown;

  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        buildGroupCandidateWhere({ applicationStatus: "INBOX", expiredAt: null })
      )
    ),
    { expiredAt: null, applicationStatus: { not: "EXPIRED" } }
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        buildGroupCandidateWhere({
          applicationStatus: "SAVED",
          expiredAt: new Date("2026-12-05T12:00:00Z"),
        })
      )
    ),
    {
      OR: [
        { expiredAt: null, applicationStatus: { not: "EXPIRED" } },
        { expiredAt: { not: null }, applicationStatus: "SAVED" },
      ],
    }
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        buildGroupCandidateWhere({ applicationStatus: "REJECTED", expiredAt: null })
      )
    ),
    {
      OR: [
        { expiredAt: null, applicationStatus: { not: "EXPIRED" } },
        { applicationStatus: "REJECTED" },
      ],
    }
  );

  const result = await updateGroupedJobStatus("justjoin-active", "REJECTED");
  assert.equal(result.success, true);
  assert.equal(result.updatedCount, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(capturedWhere)), {
    expiredAt: null,
    applicationStatus: { not: "EXPIRED" },
  });
  assert.deepEqual(updatedIds, ["justjoin-active", "nofluff-active"]);
});

test("updateGroupedJobStatus accepts a custom YYYY-MM-DD appliedAt date and rejects invalid dates", async () => {
  let txCount = 0;
  let capturedData: { appliedAt?: Date | null; applicationStatus?: Status } | undefined;
  const rows = [
    {
      id: "job-1",
      title: "Frontend Engineer",
      company: "Acme",
      source: "JustJoinIT",
      url: "https://justjoin.it/job-offer/1",
      createdAt: new Date("2026-11-18T12:00:00Z"),
      applicationStatus: "INBOX" as Status,
      appliedAt: null as Date | null,
      expiredAt: null as Date | null,
    },
  ];
  const { updateGroupedJobStatus } = loadSource<
    typeof import("../src/lib/grouped-job-status.ts")
  >("src/lib/grouped-job-status.ts", {
    "@/lib/prisma": {
      prisma: {
        $transaction: async <T>(callback: (client: unknown) => Promise<T>) => {
          txCount++;
          return callback({
            job: {
              findUnique: async () => rows[0],
              findMany: async () => rows,
              updateMany: async ({
                data,
              }: {
                data: { appliedAt?: Date | null; applicationStatus?: Status };
              }) => {
                capturedData = data;
                return { count: 1 };
              },
            },
          });
        },
      },
    },
    "@/lib/applied-date": appliedDate,
    "@/lib/job-grouping": jobGrouping,
  });

  const badResult = await updateGroupedJobStatus("job-1", "APPLIED", "2026-02-30");
  assert.equal(badResult.success, false);
  assert.equal(txCount, 0);

  const nonAppliedResult = await updateGroupedJobStatus("job-1", "SAVED", "2026-12-03");
  assert.equal(nonAppliedResult.success, false);
  assert.match(nonAppliedResult.message ?? "", /only be set when status is APPLIED/i);
  assert.equal(txCount, 0);

  const okResult = await updateGroupedJobStatus("job-1", "APPLIED", "2026-12-03");
  assert.equal(okResult.success, true);
  assert.equal(txCount, 1);
  assert.equal(okResult.appliedAt?.toISOString(), "2026-12-03T12:00:00.000Z");
  assert.equal(capturedData?.applicationStatus, "APPLIED");
  assert.equal(capturedData?.appliedAt?.toISOString(), "2026-12-03T12:00:00.000Z");
});
