import { isAuthenticated } from "@/lib/auth";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { prisma } from "@/lib/prisma";
import {
  Hash,
  Globe,
  MapPin,
  XCircle,
  ChevronDown,
  Inbox,
  Send,
  Layers,
  Bookmark,
  CalendarOff,
} from "lucide-react";
import { groupScraperUrlsByPortal, extractQueryLabel } from "@/lib/scraper-grouping";
import { RunScraperButton } from "@/components/RunScraperButton";
import { Suspense } from "react";
import { DashboardSkeleton, JobListSkeleton } from "@/components/DashboardSkeleton";
import { DashboardSearch } from "@/components/DashboardSearch";
import { DashboardFilters } from "@/components/DashboardFilters";
import {
  buildDashboardUrl,
  buildJobSearchWhere,
  collectAvailableSources,
  filterGroupedJobs,
  normalizeFilterParam,
  normalizeSalaryFilter,
  normalizeSearchQuery,
  normalizeSortForStatus,
  normalizeSortOption,
  sortGroupedJobs,
  type DashboardSortOption,
} from "@/lib/dashboard-search";
import { BulkJobList } from "@/components/BulkJobList";
import { Pagination } from "@/components/Pagination";
import { groupJobs, type MinimalJob } from "@/lib/job-grouping";
import {
  computeComparedCvHash,
  computeWorkPreferencesHash,
  sha256,
} from "@/lib/cv-hash";
import { type Job, type Category, type WorkPreference, type ScraperUrl, type ApplicationStatus } from "@prisma/client";

type JobAnalysisResult = {
  id: string;
  summary: string;
  requiredSkills: string[];
  seniority: string | null;
  location: string | null;
  workMode: string | null;
  compensation: string | null;
  workPreferenceDiff: string | null;
  recommendedCvId: string | null;
  cvMatchReason: string | null;
  cvMatchStrengths: string[];
  cvMatchGaps: string[];
  descriptionHash: string;
  comparedCvHash: string | null;
  workPreferencesHash: string | null;
  analyzedAt: Date;
  recommendedCv: { id: string; label: string } | null;
};

type InterviewPrepResult = {
  id: string;
  technicalQuestions: string[];
  behavioralQuestions: string[];
  talkingPoints: string[];
  questionsToAsk: string[];
  redFlags: string[];
  prepPriorities: string[];
  descriptionHash: string;
  comparedCvHash: string | null;
  preparedAt: Date;
};

type JobWithRelations = Job & {
  categories: Category[];
  workPreferences: WorkPreference[];
  scraperUrl: ScraperUrl | null;
  analysis: JobAnalysisResult | null;
  interviewPrep: InterviewPrepResult | null;
};

const ITEMS_PER_PAGE = 20;

// In the latest Next.js App Router, searchParams are read asynchronously
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{
    category?: string;
    status?: string;
    page?: string;
    q?: string;
    pref?: string;
    source?: string;
    sort?: string;
    salary?: string;
  }>;
}) {
  const isLoggedIn = await isAuthenticated();

  if (!isLoggedIn) {
    return (
      <div className="flex flex-col items-center justify-center text-center py-24 px-4 animate-in fade-in slide-in-from-bottom-4 duration-700">
        <div className="inline-block bg-primary/10 text-primary px-3 py-1 rounded-full text-sm font-medium mb-6">
          Preview Release 1.0
        </div>
        <h1 className="text-5xl sm:text-7xl font-bold tracking-tight mb-8">
          Your job offers, <br />
          <span className="text-primary">in one place.</span>
        </h1>
        <p className="text-xl text-muted-foreground max-w-2xl mb-12 leading-relaxed">
          Job Aggregator automatically collects, filters, and categorizes
          job postings from popular portals, creating your personalized dashboard.
        </p>
        <Link href="/login">
          <Button
            size="lg"
            className="text-lg px-8 h-14 rounded-xl shadow-lg hover:shadow-primary/25 transition-all"
          >
            Go to Dashboard
          </Button>
        </Link>
      </div>
    );
  }

  // Unwrapping searchParams (required in newer Next.js versions)
  const params = await searchParams;
  const currentCategorySlug = params.category;
  const rawStatus = (params.status || "inbox").toLowerCase();
  const validStatuses = ["inbox", "saved", "applied", "rejected", "expired", "all"] as const;
  const currentStatus = validStatuses.includes(rawStatus as (typeof validStatuses)[number])
    ? (rawStatus as (typeof validStatuses)[number])
    : "inbox";
  const currentPage = Math.max(1, parseInt(params.page || "1", 10) || 1);
  const currentQuery = normalizeSearchQuery(params.q);
  const currentPref = normalizeFilterParam(params.pref);
  const currentSource = normalizeFilterParam(params.source);
  const currentSort = normalizeSortForStatus(
    normalizeSortOption(params.sort),
    currentStatus,
  );
  const currentSalaryOnly = normalizeSalaryFilter(params.salary);

  const categoryPart = currentCategorySlug ? `category:${currentCategorySlug}` : "all";
  const suspenseKey = `${categoryPart}:status:${currentStatus}:q:${currentQuery}:pref:${currentPref}:source:${currentSource}:salary:${currentSalaryOnly ? "disclosed" : "all"}:sort:${currentSort}:page:${currentPage}`;

  return (
    <Suspense key={suspenseKey} fallback={<DashboardSkeleton />}>
      <Dashboard
        currentCategorySlug={currentCategorySlug}
        currentStatus={currentStatus}
        currentPage={currentPage}
        currentQuery={currentQuery}
        currentPref={currentPref}
        currentSource={currentSource}
        currentSort={currentSort}
        currentSalaryOnly={currentSalaryOnly}
      />
    </Suspense>
  );
}

async function Dashboard({
  currentCategorySlug,
  currentStatus,
  currentPage,
  currentQuery,
  currentPref,
  currentSource,
  currentSort,
  currentSalaryOnly,
}: {
  currentCategorySlug?: string;
  currentStatus: string;
  currentPage: number;
  currentQuery: string;
  currentPref: string;
  currentSource: string;
  currentSort: DashboardSortOption;
  currentSalaryOnly: boolean;
}) {
  const [categories, inboxJobs, workPreferences, scraperUrls, cvVersions] = await Promise.all([
    prisma.category.findMany({
      orderBy: { name: "asc" },
    }),
    prisma.job.findMany({
      where: { applicationStatus: "INBOX", expiredAt: null, categories: { some: {} } },
      select: {
        id: true,
        title: true,
        company: true,
        url: true,
        source: true,
        createdAt: true,
        updatedAt: true,
        categories: {
          select: { id: true },
        },
      },
    }),
    prisma.workPreference.findMany({
      orderBy: { name: "asc" },
    }),
    prisma.scraperUrl.findMany({
      orderBy: { createdAt: "desc" },
    }),
    prisma.cvVersion.findMany({
      orderBy: { createdAt: "asc" },
      select: { id: true, contentHash: true },
    }),
  ]);
  const currentComparedCvHash = computeComparedCvHash(cvVersions);
  const currentWorkPreferencesHash = computeWorkPreferencesHash(
    workPreferences
      .filter((workPreference) => workPreference.isActive)
      .map((workPreference) => workPreference.name)
  );

  // Partition active INBOX offers by category once in memory to avoid duplicating multi-category rows in SQL.
  const inboxJobsByCategoryId = new Map<string, MinimalJob[]>();
  for (const job of inboxJobs) {
    const minimalJob: MinimalJob = {
      id: job.id,
      title: job.title,
      company: job.company,
      url: job.url,
      source: job.source,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
    for (const cat of job.categories) {
      const bucket = inboxJobsByCategoryId.get(cat.id);
      if (bucket) {
        bucket.push(minimalJob);
      } else {
        inboxJobsByCategoryId.set(cat.id, [minimalJob]);
      }
    }
  }

  const filterWorkPreferences = workPreferences
    .filter((wp) => wp.isActive || wp.id === currentPref)
    .map((wp) => ({ id: wp.id, name: wp.name }));

  const activeCategory = currentCategorySlug
    ? categories.find((c) => c.slug === currentCategorySlug)
    : null;

  // Build Prisma where clause based on status filter, category, and search query
  const jobWhere: {
    expiredAt?: null;
    applicationStatus?: ApplicationStatus;
    categories?: { some: { id: string } };
    OR?: ReturnType<typeof buildJobSearchWhere>;
  } = {};

  if (activeCategory) {
    jobWhere.categories = { some: { id: activeCategory.id } };
  }

  if (currentQuery) {
    jobWhere.OR = buildJobSearchWhere(currentQuery);
  }

  if (currentStatus === "saved") {
    jobWhere.applicationStatus = "SAVED";
    jobWhere.expiredAt = null;
  } else if (currentStatus === "applied") {
    jobWhere.applicationStatus = "APPLIED";
  } else if (currentStatus === "rejected") {
    jobWhere.applicationStatus = "REJECTED";
  } else if (currentStatus === "expired") {
    jobWhere.applicationStatus = "EXPIRED";
  } else if (currentStatus === "all") {
    jobWhere.expiredAt = null;
  } else {
    // Default: Inbox (only INBOX status and non-expired/active)
    jobWhere.applicationStatus = "INBOX";
    jobWhere.expiredAt = null;
  }

  // Await the lazy Prisma query inside JobList so the sidebar can stream first.
  const jobsPromise = prisma.job.findMany({
    where: jobWhere,
    orderBy: { createdAt: "desc" },
    include: {
      categories: true,
      workPreferences: true,
      scraperUrl: true,
      analysis: {
        select: {
          id: true,
          summary: true,
          requiredSkills: true,
          seniority: true,
          location: true,
          workMode: true,
          compensation: true,
          workPreferenceDiff: true,
          recommendedCvId: true,
          cvMatchReason: true,
          cvMatchStrengths: true,
          cvMatchGaps: true,
          descriptionHash: true,
          comparedCvHash: true,
          workPreferencesHash: true,
          analyzedAt: true,
          recommendedCv: {
            select: { id: true, label: true },
          },
        },
      },
      interviewPrep: {
        select: {
          id: true,
          technicalQuestions: true,
          behavioralQuestions: true,
          talkingPoints: true,
          questionsToAsk: true,
          redFlags: true,
          prepPriorities: true,
          descriptionHash: true,
          comparedCvHash: true,
          preparedAt: true,
        },
      },
    }
  });

  const statusTabs = [
    { id: "inbox", label: "Inbox", icon: Inbox },
    { id: "saved", label: "Saved", icon: Bookmark },
    { id: "applied", label: "Applied", icon: Send },
    { id: "rejected", label: "Rejected", icon: XCircle },
    { id: "expired", label: "Expired", icon: CalendarOff },
    { id: "all", label: "All", icon: Layers },
  ] as const;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-8 animate-in fade-in duration-500">
      <aside className="space-y-8 lg:col-span-1">
        
        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <RunScraperButton />
        </div>

        <div>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              Categories
            </h3>
            <span className="text-[11px] text-muted-foreground/80 font-medium">
              Inbox counts
            </span>
          </div>
          <div className="space-y-2">
            {categories.length === 0 ? (
              <p className="text-sm text-muted-foreground italic px-2">
                No categories yet.
              </p>
            ) : (
              categories.map((cat) => {
                const isActive = cat.slug === currentCategorySlug;
                const categoryInboxJobs = inboxJobsByCategoryId.get(cat.id);
                const inboxCount = categoryInboxJobs ? groupJobs(categoryInboxJobs).length : 0;
                return (
                  <Link
                    key={cat.id}
                    href={buildDashboardUrl({
                      category: cat.slug,
                      status: currentStatus,
                      q: currentQuery,
                      pref: currentPref,
                      source: currentSource,
                      sort: currentSort,
                      salaryOnly: currentSalaryOnly,
                    })}
                    className={`flex flex-col gap-1 px-3 py-2.5 rounded-md transition-colors border shadow-sm ${
                      isActive 
                        ? "bg-primary text-primary-foreground border-primary" 
                        : "bg-card hover:bg-accent hover:text-accent-foreground border-border"
                    }`}
                  >
                    <div className="flex items-center gap-2 font-medium text-sm">
                      <Hash className={`h-4 w-4 shrink-0 ${isActive ? "text-primary-foreground/80" : "text-muted-foreground"}`} />
                      <span className="truncate flex-1">{cat.name}</span>
                      <span
                        title={`${inboxCount} grouped Inbox ${inboxCount === 1 ? "offer" : "offers"}`}
                        className={`ml-auto text-[10px] py-0.5 px-2 rounded-full font-bold ${isActive ? "bg-primary-foreground/20 text-primary-foreground" : "bg-primary/10 text-primary"}`}
                      >
                        {inboxCount}
                        <span className="sr-only"> grouped Inbox {inboxCount === 1 ? "offer" : "offers"}</span>
                      </span>
                    </div>
                    {cat.keywords.length > 0 && (
                      <div className={`text-[10px] pl-6 truncate ${isActive ? "text-primary-foreground/70" : "text-muted-foreground opacity-70"}`}>
                        Inc: {cat.keywords.join(", ")}
                      </div>
                    )}
                    {cat.excluded.length > 0 && (
                      <div className={`text-[10px] pl-6 truncate ${isActive ? "text-primary-foreground/70" : "text-destructive/80"}`}>
                        Exc: {cat.excluded.join(", ")}
                      </div>
                    )}
                  </Link>
                );
              })
            )}
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">
            Work Preferences
          </h3>
          <div className="space-y-2">
            {workPreferences.map((pref) => (
              <div key={pref.id} className={`flex flex-col gap-1 px-3 py-2.5 rounded-md border shadow-sm transition-colors ${pref.isActive ? "bg-card" : "bg-muted/30"}`}>
                <div className="flex items-center gap-2 font-medium text-sm">
                  <MapPin className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="truncate">{pref.name}</span>
                </div>
                <div className="flex items-center justify-between pl-6 mt-0.5">
                  <div className="text-[10px] text-muted-foreground truncate opacity-70 pr-2">
                    {pref.keywords.join(", ")}
                  </div>
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pref.isActive ? "bg-green-500" : "bg-yellow-500"}`} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Scraping Sources grouped by portal — each portal is an expandable accordion */}
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">
            Scraping Sources
          </h3>
          {scraperUrls.length === 0 ? (
            <p className="text-sm text-muted-foreground italic px-2">No sources yet.</p>
          ) : (
            <div className="space-y-2">
              {groupScraperUrlsByPortal(scraperUrls).map((group) => (
                <details
                  key={group.portal}
                  className="group rounded-md border shadow-sm overflow-hidden"
                  open={group.urls.length === 1}
                >
                  {/* Portal header — acts as the accordion trigger */}
                  <summary className="flex items-center gap-2 px-3 py-2.5 cursor-pointer select-none list-none bg-card hover:bg-accent transition-colors">
                    <Globe className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="flex-1 text-sm font-medium truncate">{group.portal}</span>
                    {/* Badge: count of active variants */}
                    <span className="text-[10px] py-0.5 px-2 rounded-full font-bold bg-primary/10 text-primary">
                      {group.urls.filter((u) => u.isActive).length}/{group.urls.length}
                    </span>
                    {/* Status dot: green if any active, yellow if all inactive */}
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        group.anyActive ? "bg-green-500" : "bg-yellow-500"
                      }`}
                    />
                    {/* Chevron rotates 180° when the details element is open */}
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
                  </summary>

                  {/* Variant list */}
                  <div className="divide-y border-t">
                    {group.urls.map((u) => (
                      <div
                        key={u.id}
                        className={`flex items-center gap-2 px-3 py-2 text-sm ${
                          u.isActive ? "bg-card" : "bg-muted/30"
                        }`}
                      >
                        {/* Clean query label without redundant portal prefix */}
                        <span className="flex-1 truncate text-muted-foreground">
                          {extractQueryLabel(u.name, group.portal, u.url)}
                        </span>
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            u.isActive ? "bg-green-500" : "bg-yellow-500"
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          )}
        </div>

      </aside>

      <div className="lg:col-span-3 space-y-6">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-3xl font-bold tracking-tight">
              {activeCategory ? `Job Board: ${activeCategory.name}` : "Job Board: All"}
            </h1>
            {activeCategory && (
              <Link
                href={buildDashboardUrl({
                  status: currentStatus,
                  q: currentQuery,
                  pref: currentPref,
                  source: currentSource,
                  sort: currentSort,
                  salaryOnly: currentSalaryOnly,
                })}
              >
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
                  <XCircle className="h-4 w-4 mr-2" />
                  Clear filter
                </Button>
              </Link>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            {/* Status Filter Tabs */}
            <div className="flex items-center gap-1 p-1 bg-muted/60 border rounded-xl w-fit overflow-x-auto max-w-full">
              {statusTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = currentStatus === tab.id;
                return (
                  <Link
                    key={tab.id}
                    href={buildDashboardUrl({
                      category: currentCategorySlug,
                      status: tab.id,
                      q: currentQuery,
                      pref: currentPref,
                      source: currentSource,
                      sort: normalizeSortForStatus(currentSort, tab.id),
                      salaryOnly: currentSalaryOnly,
                    })}
                    className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all ${
                      isActive
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground hover:bg-card/40"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{tab.label}</span>
                  </Link>
                );
              })}
            </div>

            <DashboardSearch
              initialQuery={currentQuery}
              currentCategory={currentCategorySlug}
              currentStatus={currentStatus}
              currentPref={currentPref}
              currentSource={currentSource}
              currentSort={currentSort}
              currentSalaryOnly={currentSalaryOnly}
            />
          </div>
        </div>

        <Suspense
          key={`${currentCategorySlug || "all"}:${currentStatus}:${currentQuery}:${currentPref}:${currentSource}:${currentSalaryOnly ? "disclosed" : "all"}:${currentSort}:${currentPage}`}
          fallback={<JobListSkeleton />}
        >
          <JobList
            jobsPromise={jobsPromise}
            workPreferences={filterWorkPreferences}
            currentPage={currentPage}
            currentCategorySlug={currentCategorySlug}
            currentStatus={currentStatus}
            currentQuery={currentQuery}
            currentPref={currentPref}
            currentSource={currentSource}
            currentSort={currentSort}
            currentSalaryOnly={currentSalaryOnly}
            currentComparedCvHash={currentComparedCvHash}
            currentWorkPreferencesHash={currentWorkPreferencesHash}
          />
        </Suspense>
      </div>
    </div>
  );
}

async function JobList({
  jobsPromise,
  workPreferences,
  currentPage,
  currentCategorySlug,
  currentStatus,
  currentQuery,
  currentPref,
  currentSource,
  currentSort,
  currentSalaryOnly,
  currentComparedCvHash,
  currentWorkPreferencesHash,
}: {
  jobsPromise: Promise<JobWithRelations[]>;
  workPreferences: { id: string; name: string }[];
  currentPage: number;
  currentCategorySlug?: string;
  currentStatus: string;
  currentQuery: string;
  currentPref: string;
  currentSource: string;
  currentSort: DashboardSortOption;
  currentSalaryOnly: boolean;
  currentComparedCvHash: string | null;
  currentWorkPreferencesHash: string | null;
}) {
  const jobs = await jobsPromise;
  // Map the nested recommendedCv label into the flat analysis shape expected by groupJobs
  const jobsWithMappedAnalysis = jobs.map((job) => ({
    ...job,
    salary: job.salary ?? null,
    analysis: job.analysis
      ? {
          ...job.analysis,
          recommendedCvLabel: job.analysis.recommendedCv?.label ?? null,
        }
      : null,
  }));
  const allGroupedJobs = groupJobs(jobsWithMappedAnalysis);
  const availableSources = collectAvailableSources(allGroupedJobs, currentSource);
  const filteredJobs = filterGroupedJobs(allGroupedJobs, {
    pref: currentPref,
    source: currentSource,
    salaryOnly: currentSalaryOnly,
  });
  const groupedJobs = sortGroupedJobs(filteredJobs, {
    status: currentStatus,
    sort: currentSort,
  });
  const descriptionHashes = Object.fromEntries(
    jobs.map((job) => [
      job.id,
      job.description?.trim() ? sha256(job.description.trim()) : null,
    ]),
  );
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  const shouldRenderFilters =
    allGroupedJobs.length > 0 ||
    Boolean(currentPref || currentSource || currentSalaryOnly || currentSort !== "default");

  const wrapWithFilters = (content: React.ReactNode) =>
    shouldRenderFilters ? (
      <div className="space-y-4">
        <DashboardFilters
          workPreferences={workPreferences}
          sources={availableSources}
          currentCategory={currentCategorySlug}
          currentStatus={currentStatus}
          currentQuery={currentQuery}
          currentPref={currentPref}
          currentSource={currentSource}
          currentSort={currentSort}
          currentSalaryOnly={currentSalaryOnly}
        />
        {content}
      </div>
    ) : (
      content
    );

  if (groupedJobs.length === 0) {
    if (currentQuery || currentPref || currentSource || currentSalaryOnly) {
      return wrapWithFilters(
        <div className="bg-card border rounded-xl p-12 text-center shadow-sm">
          <h3 className="text-xl font-semibold mb-2">No matching jobs found</h3>
          <p className="text-muted-foreground mb-6 max-w-md mx-auto">
            {currentQuery
              ? `No offers matched "${currentQuery}" with your active filters in this view.`
              : "No offers matched the active filters in this view. Try clearing your filters."}
          </p>
          <Link
            href={buildDashboardUrl({
              category: currentCategorySlug,
              status: currentStatus,
              sort: currentSort,
            })}
          >
            <Button variant="outline">
              {currentQuery ? "Clear search & filters" : "Clear filters"}
            </Button>
          </Link>
        </div>
      );
    }

    if (currentStatus === "saved") {
      return (
        <div className="bg-card border rounded-xl p-12 text-center shadow-sm">
          <h3 className="text-xl font-semibold mb-2">No saved jobs yet</h3>
          <p className="text-muted-foreground mb-6 max-w-md mx-auto">
            Bookmark interesting offers in your Inbox using the &quot;Save&quot; action to review and apply later.
          </p>
          <Link href={buildDashboardUrl({ category: currentCategorySlug, status: "inbox" })}>
            <Button variant="outline">Browse Inbox</Button>
          </Link>
        </div>
      );
    }

    if (currentStatus === "applied") {
      return (
        <div className="bg-card border rounded-xl p-12 text-center shadow-sm">
          <h3 className="text-xl font-semibold mb-2">No applied jobs yet</h3>
          <p className="text-muted-foreground mb-6 max-w-md mx-auto">
            Once you submit your application, mark offers as &quot;Applied&quot; to track your progress here.
          </p>
          <Link href={buildDashboardUrl({ category: currentCategorySlug, status: "inbox" })}>
            <Button variant="outline">Browse Inbox</Button>
          </Link>
        </div>
      );
    }

    if (currentStatus === "rejected") {
      return (
        <div className="bg-card border rounded-xl p-12 text-center shadow-sm">
          <h3 className="text-xl font-semibold mb-2">No rejected jobs</h3>
          <p className="text-muted-foreground mb-6 max-w-md mx-auto">
            Offers you dismiss will be moved here so they don&apos;t clutter your Inbox.
          </p>
          <Link href={buildDashboardUrl({ category: currentCategorySlug, status: "inbox" })}>
            <Button variant="outline">Browse Inbox</Button>
          </Link>
        </div>
      );
    }

    if (currentStatus === "expired") {
      return (
        <div className="bg-card border rounded-xl p-12 text-center shadow-sm">
          <h3 className="text-xl font-semibold mb-2">No expired jobs</h3>
          <p className="text-muted-foreground mb-6 max-w-md mx-auto">
            Offers marked as expired will be moved here so they don&apos;t clutter your active lists.
          </p>
          <Link href={buildDashboardUrl({ category: currentCategorySlug, status: "inbox" })}>
            <Button variant="outline">Browse Inbox</Button>
          </Link>
        </div>
      );
    }

    return (
      <div className="bg-card border rounded-xl p-12 text-center shadow-sm">
        <h3 className="text-xl font-semibold mb-2">No jobs found</h3>
        <p className="text-muted-foreground mb-6 max-w-md mx-auto">
          We couldn&apos;t find any job postings matching your current criteria. Wait for the next scraper run or adjust your categories.
        </p>
        <Link href="/settings/categories">
          <Button variant="outline">Manage Settings</Button>
        </Link>
      </div>
    );
  }

  const totalItems = groupedJobs.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ITEMS_PER_PAGE));
  const validPage = Math.min(Math.max(1, currentPage), totalPages);

  const startIndex = (validPage - 1) * ITEMS_PER_PAGE;
  const paginatedJobs = groupedJobs.slice(startIndex, startIndex + ITEMS_PER_PAGE);

  return wrapWithFilters(
    <div className="space-y-6">
      <BulkJobList
        jobs={paginatedJobs}
        now={now}
        currentComparedCvHash={currentComparedCvHash}
        currentWorkPreferencesHash={currentWorkPreferencesHash}
        descriptionHashes={descriptionHashes}
        currentStatus={currentStatus}
      />

      {/* Reusable Pagination Component */}
      <Pagination
        currentPage={validPage}
        totalPages={totalPages}
        totalItems={totalItems}
        pageSize={ITEMS_PER_PAGE}
        itemName="offers"
        getPageUrl={(targetPage) =>
          buildDashboardUrl({
            category: currentCategorySlug,
            status: currentStatus,
            page: targetPage,
            q: currentQuery,
            pref: currentPref,
            source: currentSource,
            sort: currentSort,
            salaryOnly: currentSalaryOnly,
          })
        }
      />
    </div>
  );
}
