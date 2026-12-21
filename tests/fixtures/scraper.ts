import { loadSource } from "../helpers.ts";
import * as jobGrouping from "../../src/lib/job-grouping.ts";

const mode = process.argv[2] ?? "";
const record = (event: Record<string, unknown>) => console.log(JSON.stringify(event));
const job = {
  title: "React developer",
  company: mode === "inherit-saved" ? "Acme" : null,
  url: "https://justjoin.it/job-offer/test",
  source: "JustJoinIT",
  rawContent: "React",
};
let writes = 0;
const prisma = {
  scrapeHistory: {
    create: async () => {
      if (mode === "initial-history-failure") throw new Error("Initial history failed");
      return { id: "history" };
    },
    update: async ({ data }: { data: Record<string, unknown> }) => {
      if (mode === "history-update-failure") throw new Error("History update failed");
      record({ history: data });
    },
  },
  scraperUrl: { findMany: async () => mode === "no-targets" ? [] : [{ id: "target", url:
    mode.startsWith("nofluff-") ? "https://nofluffjobs.com/pl/frontend" :
    ["pracuj-success", "pracuj-id-prefix-collision"].includes(mode) ? "https://www.pracuj.pl/praca/react;kw" :
    mode === "pracuj-lookalike-domain" ? "https://pracuj.pl.example.test/praca" :
    mode === "lookalike-domain" ? "https://nofluffjobs.com.example.test/pl" : "https://justjoin.it/all-offers",
  }] },
  category: { findMany: async () => {
    if (mode === "fatal-lookup" || mode === "history-update-failure") throw new Error("Lookup failed");
    return [];
  } },
  workPreference: { findMany: async () => [] },
  job: {
    findMany: async ({ where }: { where: { source?: string; expiredAt?: null } }) => {
      if (mode === "pracuj-id-prefix-collision" && where.source === "Pracuj.pl") {
        return [
          { id: "lookalike", url: "https://www.pracuj.pl/praca/other,oferta,10012345678" },
          { id: "exact", url: "https://www.pracuj.pl/praca/old-slug,oferta,1001234567" },
        ];
      }
      if (where.expiredAt === null) {
        return mode === "inherit-saved"
          ? [
              {
                id: "saved-existing",
                title: "React developer",
                company: "Acme LLC",
                source: "NoFluffJobs",
                url: "https://nofluffjobs.com/pl/job/react-developer",
                createdAt: new Date("2026-11-18T10:00:00Z"),
                applicationStatus: "SAVED",
                appliedAt: null,
              },
            ]
          : [];
      }
      record({ availabilityRead: where.source });
      return ["nofluff-availability", "nofluff-status-error"].includes(mode) ? [
        { id: "expired", url: "https://nofluffjobs.com/pl/job/expired", updatedAt: new Date("2026-10-01"), expiredAt: null },
        { id: "active", url: "https://nofluffjobs.com/pl/job/active", updatedAt: new Date("2026-10-01"), expiredAt: null },
      ] : [];
    },
    updateMany: async ({ where, data }: { where: { id: string }; data: { expiredAt: Date | null } }) => {
      record({ availabilityChanged: where.id, expired: data.expiredAt !== null });
      return { count: 1 };
    },
    findUnique: async () =>
      mode === "nonmatching-existing"
        ? { id: "job" }
        : mode === "preserve-salary-on-update"
          ? { id: "existing-job", url: job.url, scraperUrlId: "target" }
          : null,
    delete: async ({ where }: { where: { url: string } }) => record({ deleted: true, url: where.url }),
    deleteMany: async () => { record({ cleanup: true }); return { count: 0 }; },
    upsert: async ({
      create,
      update,
    }: {
      create: {
        source: string;
        url: string;
        applicationStatus: string;
        appliedAt: Date | null;
      };
      update: Record<string, unknown>;
    }) => {
      writes++;
      if (mode === "write-failure" || (mode === "partial" && writes === 2)) throw new Error("Write failed");
      record({
        saved: true,
        source: create.source,
        url: create.url,
        applicationStatus: create.applicationStatus,
        appliedAt: create.appliedAt?.toISOString() ?? null,
        hasUpdateSalaryKey: "salary" in update,
      });
    },
  },
  $disconnect: async () => {
    record({ disconnected: true });
    if (mode === "disconnect-failure") throw new Error("Disconnect failed");
  },
};

const page = {
  on() {},
  goto: async () => {
    if (mode === "timeout") throw new Error("Navigation timeout");
    return { ok: () => false, status: () => 503 };
  },
};
const jobSalaryLib = loadSource<typeof import("../../src/lib/job-salary.ts")>("src/lib/job-salary.ts", {});
const realAdapter = loadSource<typeof import("../../src/scripts/scraper/adapters/justjoinit")>("src/scripts/scraper/adapters/justjoinit.ts", {
  "../../../lib/job-salary": jobSalaryLib,
  playwright: { chromium: { launch: async () => ({
    newContext: async () => {
      if (mode === "context-failure") throw new Error("Browser context failed");
      return { newPage: async () => page };
    },
    close: async () => record({ browserClosed: true }),
  }) } },
}).justJoinItAdapter;

loadSource("src/scripts/scraper/run.ts", {
  dotenv: { config() {} },
  "../../lib/prisma": { prisma },
  "../../lib/job-grouping": jobGrouping,
  "./engine": { processJob: (raw: typeof job) => ({ ...raw, matchedCategories: ["nonmatching-existing", "pracuj-id-prefix-collision"].includes(mode) ? [] : ["Frontend"], matchedPreferences: [] }) },
  "./availability": loadSource("src/scripts/scraper/availability.ts"),
  "./adapters/nofluffjobs": { noFluffJobsAdapter: {
    domain: "nofluffjobs.com", sourceName: "NoFluffJobs", scrape: async () => {
      record({ adapter: "NoFluffJobs" });
      if (mode === "nofluff-source-failure") throw new Error("No Fluff Jobs listing blocked");
      return [{ ...job, source: "NoFluffJobs", url: "https://nofluffjobs.com/pl/job/react-developer" }];
    },
    getStatus: async (url: string) => {
      if (mode === "nofluff-status-error") throw new Error("Status page blocked");
      return url.endsWith("/expired") ? "expired" : "active";
    },
  } },
  "./adapters/pracuj": { pracujAdapter: {
    domain: "pracuj.pl", sourceName: "Pracuj.pl", scrape: async () => {
      record({ adapter: "Pracuj.pl" });
      return [{ ...job, source: "Pracuj.pl", url: "https://www.pracuj.pl/praca/react-developer,oferta,1001234567" }];
    },
  } },
  "./adapters/theprotocol": { theProtocolAdapter: {
    domain: "theprotocol.it", sourceName: "Theprotocol.it", scrape: async () => {
      record({ adapter: "Theprotocol.it" });
      return [{ ...job, source: "Theprotocol.it", url: "https://theprotocol.it/praca/react-developer,oferta,01000000" }];
    },
  } },
  "./adapters/justjoinit": { justJoinItAdapter: ["timeout", "http-error", "context-failure"].includes(mode) ? realAdapter : {
    domain: "justjoin.it", sourceName: "JustJoinIT", scrape: async () => {
      if (mode === "source-failure") throw new Error("Source failed");
      if (mode === "empty") return [];
      return mode === "partial" ? [job, { ...job, url: job.url + "-2" }] : [job];
    },
  } },
}, { process });
