import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import * as cheerio from "cheerio";
import { z } from "zod";
import type { GroupedJob } from "../src/lib/job-grouping.ts";
import { loadSource } from "./helpers.ts";

const require = createRequire(import.meta.url);
const { createElement } = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
const { load } = require("cheerio") as typeof import("cheerio");

const jobSalaryLib = loadSource<typeof import("../src/lib/job-salary.ts")>(
  "src/lib/job-salary.ts",
  {},
);
const groupingLib = loadSource<typeof import("../src/lib/job-grouping.ts")>(
  "src/lib/job-grouping.ts",
  {},
);
const searchLib = loadSource<typeof import("../src/lib/dashboard-search.ts")>(
  "src/lib/dashboard-search.ts",
  {},
);

describe("Job salary extraction, grouping, filtering, and UI", () => {
  test("normalizeSalaryText and formatStructuredSalary normalize disclosed ranges and drop placeholders", () => {
    assert.equal(jobSalaryLib.normalizeSalaryText("  18 000 - 24 000   PLN "), "18 000 - 24 000 PLN");
    assert.equal(jobSalaryLib.normalizeSalaryText("Undisclosed"), null);
    assert.equal(jobSalaryLib.normalizeSalaryText("Do uzgodnienia"), null);
    assert.equal(jobSalaryLib.normalizeSalaryText("   "), null);

    assert.equal(
      jobSalaryLib.formatStructuredSalary({
        from: 18000,
        to: 25000,
        currency: "pln",
        period: "Month",
        type: "b2b",
      }),
      "18 000–25 000 PLN / mo (B2B)",
    );

    assert.equal(
      jobSalaryLib.formatStructuredSalary({
        from: 120,
        to: null,
        currency: "PLN",
        period: "hour",
        type: "permanent",
      }),
      "120+ PLN / h (UoP)",
    );
  });

  test("portal salary extractors handle JustJoinIT, NoFluffJobs, and Theprotocol.it payloads", () => {
    assert.equal(
      jobSalaryLib.extractNoFluffSalary({
        from: 20000,
        to: 25000,
        currency: "PLN",
        period: "Month",
        type: "b2b",
      }),
      "20 000–25 000 PLN / mo (B2B)",
    );

    assert.equal(
      jobSalaryLib.extractNoFluffSalary({
        type: "range",
        currency: "pln",
        period: "month",
        rates: [{ type: "b2b", range: [22000, 28000] }],
      }),
      "22 000–28 000 PLN / mo (B2B)",
    );

    assert.equal(
      jobSalaryLib.extractJustJoinSalary({
        employmentTypes: [
          { from: null, to: null, type: "b2b", currency: "pln" },
          { from: 18000, to: 24000, currency: "pln", type: "b2b", unit: "month" },
          { from: 15000, to: 20000, currency: "pln", type: "permanent", unit: "month" },
        ],
      }),
      "18 000–24 000 PLN / mo (B2B) | 15 000–20 000 PLN / mo (UoP)",
    );

    assert.equal(
      jobSalaryLib.extractJustJoinSalary({
        employmentTypes: [
          { type: "b2b", salary: { from: 19000, to: 26000, currency: "pln", unit: "month" } },
        ],
      }),
      "19 000–26 000 PLN / mo (B2B)",
    );

    const partialProtocol = jobSalaryLib.extractTheProtocolSalaryDetails({
      salary: { to: 20825, currency: "zł", timeUnit: { shortForm: "mth." } },
      typesOfContracts: [],
    });
    assert.equal(partialProtocol.salary, "up to 20 825 zł / mo");
    assert.equal(partialProtocol.hasBothBounds, false);

    const completeProtocol = jobSalaryLib.extractTheProtocolSalaryDetails({
      typesOfContracts: [
        {
          name: "B2B",
          salary: { from: 17000, to: 22000, currency: "PLN", timeUnit: { shortForm: "mies." } },
        },
      ],
    });
    assert.equal(completeProtocol.salary, "17 000–22 000 PLN / mo (B2B)");
    assert.equal(completeProtocol.hasBothBounds, true);

    assert.equal(
      jobSalaryLib.extractTheProtocolSalary({
        typesOfContracts: [
          {
            name: "B2B",
            salary: { from: 17000, to: 22000, currency: "PLN", timeUnit: { shortForm: "mies." } },
          },
        ],
      }),
      "17 000–22 000 PLN / mo (B2B)",
    );

    assert.equal(
      jobSalaryLib.extractTheProtocolSalary({
        salary: { to: 20825, currency: "zł", timeUnit: { shortForm: "mth." } },
        typesOfContracts: [
          {
            name: "CoE",
            salary: {
              from: "14600",
              to: 20825,
              currency: "zł",
              timeUnit: { shortForm: "mth." },
            },
          },
        ],
      }),
      "14 600–20 825 zł / mo (CoE)",
    );

    assert.equal(
      jobSalaryLib.extractTheProtocolSalary({ salary: "16 000–21 000 zł brutto / mies." }),
      "16 000–21 000 zł brutto / mies.",
    );

    assert.equal(
      jobSalaryLib.extractTheProtocolSalary({
        salary: { to: 17000, currency: "zł", timeUnit: { shortForm: "mies." } },
        typesOfContracts: [
          {
            salary: {
              from: 9000,
              to: 17000,
              currencySymbol: "zł",
              timeUnit: { shortForm: "mies." },
            },
          },
        ],
      }),
      "9 000–17 000 zł / mo",
    );

    assert.equal(
      jobSalaryLib.extractSalaryFromDomLines([
        "DreamAI Technologies",
        "Junior Full Stack Developer",
        "7\u00a0500 - 10\u00a0000",
        "PLN/month",
      ]),
      "7 500–10 000 PLN / mo",
    );
    assert.equal(
      jobSalaryLib.extractSalaryFromDomLines(["179,15 - 192,59", "PLN/h"]),
      "179.15–192.59 PLN / h",
    );
    assert.equal(
      jobSalaryLib.extractSalaryFromDomLines(["26\u00a0237", "PLN/month"]),
      "26 237 PLN / mo",
    );
    assert.equal(
      jobSalaryLib.extractSalaryFromDomLines(["Senior Developer", "Undisclosed Salary", "React"]),
      null,
    );
  });

  test("NoFluffJobs and Theprotocol.it adapters populateScrapedJob.salary when disclosed", () => {
    const { parseNoFluffJobs, parseNoFluffJobsResponse } = loadSource<
      typeof import("../src/scripts/scraper/adapters/nofluffjobs.ts")
    >("src/scripts/scraper/adapters/nofluffjobs.ts", {
      cheerio,
      "../../../lib/job-salary": jobSalaryLib,
    });

    const htmlJobs = parseNoFluffJobs(`
      <a class="posting-list-item" href="/pl/job/react-dev">
        <h3 class="posting-title__position">React Developer</h3>
        <span data-cy="salary ranges on the job offer listing">20 000 – 25 000 PLN</span>
        <span data-cy="salary ranges on the job offer listing">130 – 150 PLN/h</span>
        <h4 class="company-name">Acme</h4>
      </a>
    `);
    assert.equal(htmlJobs[0].salary, "20 000 – 25 000 PLN | 130 – 150 PLN/h");

    const apiJobs = parseNoFluffJobsResponse({
      postings: [
        {
          title: "React Developer",
          url: "react-dev",
          name: "Acme",
          salary: { from: 19000, to: 23000, currency: "PLN", period: "Month", type: "b2b" },
        },
      ],
    });
    assert.equal(apiJobs[0].salary, "19 000–23 000 PLN / mo (B2B)");

    const { parseTheProtocolOffersResponse } = loadSource<
      typeof import("../src/scripts/scraper/adapters/theprotocol.ts")
    >("src/scripts/scraper/adapters/theprotocol.ts", {
      "../../../lib/job-salary": jobSalaryLib,
      playwright: { chromium: {} },
    });
    const protocolJobs = parseTheProtocolOffersResponse({
      offers: [
        {
          id: "1",
          title: "Frontend Dev",
          employer: "Beta",
          offerUrlName: "frontend-dev,oferta,1",
          typesOfContracts: [{ name: "B2B", salary: "18 000–22 000 zł / mies." }],
        },
      ],
    });
    assert.equal(protocolJobs[0].salary, "18 000–22 000 zł / mies.");
  });

  test("groupJobs inherits salary from a sibling portal listing when primary has no salary", () => {
    const now = new Date("2026-12-20T10:00:00Z");
    const earlier = new Date("2026-12-19T10:00:00Z");
    const grouped = groupingLib.groupJobs([
      {
        id: "primary-no-salary",
        title: "Senior React Developer",
        company: "Acme Corp",
        url: "https://theprotocol.it/praca/acme-react,oferta,1",
        source: "Theprotocol.it",
        salary: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "sibling-with-salary",
        title: "Senior React Developer",
        company: "Acme Corp",
        url: "https://nofluffjobs.com/pl/job/acme-react",
        source: "NoFluffJobs",
        salary: "22 000–28 000 PLN / mo (B2B)",
        createdAt: earlier,
        updatedAt: earlier,
      },
    ]);

    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].salary, "22 000–28 000 PLN / mo (B2B)");
  });

  test("JobCard renders job.salary, falls back to analysis.compensation, and hides when absent", () => {
    const { JobCard } = loadSource<{
      JobCard: (props: {
        job: GroupedJob;
        now: number;
        currentComparedCvHash: string | null;
        currentDescriptionHash: string | null;
      }) => ReturnType<typeof createElement>;
    }>("src/components/JobCard.tsx", {
      react: {
        useState: (initial: unknown) => [initial, () => {}],
        useTransition: () => [false, (fn: () => void) => fn()],
      },
      "@/app/actions/job": { updateGroupedJobStatus: async () => ({ success: true }) },
      "@/lib/applied-date": loadSource("src/lib/applied-date.ts", {}),
      "@/app/actions/jobAnalysisActions": { analyzeJob: async () => ({ ok: false }) },
      "@/app/actions/interviewPrepActions": { generateInterviewPrep: async () => ({ ok: false }) },
      "@/components/ui/toast": { toast: { add: () => "" } },
      "@/lib/utils": {
        cn: (...args: unknown[]) => args.flat().filter((x): x is string => typeof x === "string" && x.length > 0).join(" "),
      },
      "react/jsx-runtime": require("react/jsx-runtime"),
      "lucide-react": require("lucide-react"),
    });

    const baseTime = new Date("2026-12-20T10:00:00Z");
    const makeCardJob = (overrides: Partial<GroupedJob>): GroupedJob => ({
      id: "c1",
      title: "React Dev",
      company: "Acme",
      url: "https://justjoin.it/1",
      createdAt: baseTime,
      updatedAt: baseTime,
      categories: [],
      workPreferences: [],
      sources: [{ source: "JustJoinIT", url: "https://justjoin.it/1", createdAt: baseTime }],
      relatedVariants: [],
      applicationStatus: "INBOX",
      appliedAt: null,
      hasDescription: false,
      analysis: null,
      interviewPrep: null,
      ...overrides,
    });

    const $withSalary = load(
      renderToStaticMarkup(
        createElement(JobCard, {
          job: makeCardJob({ salary: "18 000–24 000 PLN / mo (B2B)" }),
          now: baseTime.getTime(),
          currentComparedCvHash: null,
          currentDescriptionHash: null,
        }),
      ),
    );
    assert.match($withSalary("[title='Salary / compensation']").text(), /18 000–24 000 PLN \/ mo \(B2B\)/);

    const $multiSalary = load(
      renderToStaticMarkup(
        createElement(JobCard, {
          job: makeCardJob({ salary: "18 000–22 000 zł / mo | 107–140 zł / h" }),
          now: baseTime.getTime(),
          currentComparedCvHash: null,
          currentDescriptionHash: null,
        }),
      ),
    );
    assert.equal(
      $multiSalary("[title='Salary / compensation']").text(),
      "18 000–22 000 zł / mo | 107–140 zł / h",
    );
    const boldAmounts = $multiSalary("[title='Salary / compensation'] span.font-semibold")
      .map((_, el) => $multiSalary(el).text())
      .get();
    assert.deepEqual(boldAmounts, ["18 000–22 000 zł", "107–140 zł"]);

    const $withAiFallback = load(
      renderToStaticMarkup(
        createElement(JobCard, {
          job: makeCardJob({
            salary: null,
            analysis: {
              id: "a1",
              summary: "Summary",
              requiredSkills: [],
              seniority: null,
              location: null,
              workMode: null,
              compensation: "20 000 PLN net B2B",
              workPreferenceDiff: null,
              recommendedCvId: null,
              recommendedCvLabel: null,
              cvMatchReason: null,
              cvMatchStrengths: [],
              cvMatchGaps: [],
              descriptionHash: "h",
              comparedCvHash: null,
              workPreferencesHash: null,
              analyzedAt: baseTime,
            },
          }),
          now: baseTime.getTime(),
          currentComparedCvHash: null,
          currentDescriptionHash: null,
        }),
      ),
    );
    assert.match($withAiFallback("[title='Salary / compensation']").text(), /20 000 PLN net B2B/);

    const $noSalary = load(
      renderToStaticMarkup(
        createElement(JobCard, {
          job: makeCardJob({ salary: null, analysis: null }),
          now: baseTime.getTime(),
          currentComparedCvHash: null,
          currentDescriptionHash: null,
        }),
      ),
    );
    assert.equal($noSalary("[title='Salary / compensation']").length, 0);
  });

  test("salaryOnly URL parameter and post-grouping filter include disclosed salary offers", () => {
    assert.equal(
      searchLib.buildDashboardUrl({ status: "inbox", salaryOnly: true }),
      "/?salary=disclosed",
    );
    assert.equal(searchLib.normalizeSalaryFilter("disclosed"), true);
    assert.equal(searchLib.normalizeSalaryFilter(undefined), false);

    const now = new Date("2026-12-20T10:00:00Z");
    const withSalary: GroupedJob = {
      id: "s1",
      title: "Frontend",
      company: "A",
      salary: "20 000 PLN",
      url: "https://justjoin.it/s1",
      createdAt: now,
      updatedAt: now,
      categories: [],
      workPreferences: [],
      sources: [{ source: "JustJoinIT", url: "https://justjoin.it/s1", createdAt: now }],
      relatedVariants: [],
      applicationStatus: "INBOX",
      appliedAt: null,
      hasDescription: false,
      analysis: null,
      interviewPrep: null,
    };
    const withoutSalary: GroupedJob = {
      ...withSalary,
      id: "s2",
      salary: null,
    };

    const filtered = searchLib.filterGroupedJobs([withSalary, withoutSalary], { salaryOnly: true });
    assert.deepEqual(Array.from(filtered, (j) => j.id), ["s1"]);

    const jobSourceLib = loadSource<typeof import("../src/lib/job-source.ts")>("src/lib/job-source.ts", {});
    const { validateManualJobInput } = loadSource<typeof import("../src/lib/manual-job.ts")>(
      "src/lib/manual-job.ts",
      { zod: { z }, "@/lib/job-source": jobSourceLib, "@/lib/job-salary": jobSalaryLib },
    );

    const manualValid = validateManualJobInput({
      title: "Frontend Dev",
      url: "https://example.com/job/1",
      salary: "  18 000 PLN B2B ",
      description: "React & TypeScript",
    });
    assert.equal(manualValid.ok, true);
    if (manualValid.ok) {
      assert.equal(manualValid.data.salary, "18 000 PLN B2B");
    }

    const manualNegotiable = validateManualJobInput({
      title: "Frontend Dev",
      url: "https://example.com/job/2",
      salary: "Negotiable",
      description: "React & TypeScript",
    });
    assert.equal(manualNegotiable.ok, true);
    if (manualNegotiable.ok) {
      assert.equal(manualNegotiable.data.salary, null);
    }
  });
});
