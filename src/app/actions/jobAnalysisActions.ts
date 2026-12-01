// src/app/actions/jobAnalysisActions.ts
"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { sha256, computeComparedCvHash } from "@/lib/cv-parser";
import { computeWorkPreferencesHash } from "@/lib/cv-hash";
import { verifyAuth } from "@/lib/auth";
import { friendlyAiError } from "@/lib/ai-error";
import { generateObjectWithFallback } from "@/lib/ai-model-fallback";
import {
  CV_COMPARISON_GUARDRAILS,
  CvComparisonSchemaFields,
  WORK_CONTEXT_GUARDRAILS,
  WorkContextSchemaFields,
  escapeXmlAttr,
  formatCandidateCvsPromptSection,
  sanitizeXmlBlockContent,
} from "@/lib/cv-comparison";

async function requireAuth() {
  await verifyAuth();
}

const JobAnalysisSchema = z.object({
  summary: z.string().describe("Concise overview of the role and team"),
  requiredSkills: z.array(z.string()).describe("Key technical and domain skills"),
  seniority: z.string().nullable().describe("e.g., Junior, Mid, Senior, Lead, or null"),
  compensation: z.string().nullable().describe("Salary range if mentioned, or null"),
  ...WorkContextSchemaFields,
  ...CvComparisonSchemaFields,
});

export async function analyzeJob(jobId: string) {
  await requireAuth();

  const job = await prisma.job.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      title: true,
      company: true,
      description: true,
      workPreferences: { select: { name: true } },
    },
  });

  if (!job || !job.description || job.description.trim().length === 0) {
    return {
      ok: false,
      error: "This job listing does not have a description to analyze.",
    };
  }

  const [cvVersions, activeWorkPreferences] = await Promise.all([
    prisma.cvVersion.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        label: true,
        extractedText: true,
        contentHash: true,
      },
    }),
    prisma.workPreference.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { name: true },
    }),
  ]);

  const descriptionHash = sha256(job.description.trim());
  const comparedCvHash = computeComparedCvHash(cvVersions);
  const workPreferencesHash = computeWorkPreferencesHash(
    activeWorkPreferences.map((workPreference) => workPreference.name)
  );

  // Format CVs inside XML tags with prompt-injection guardrails
  const cvPromptSection = formatCandidateCvsPromptSection(cvVersions);

  const apiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return {
      ok: false,
      error:
        "Google Gemini API key is missing. Please set GOOGLE_GENERATIVE_AI_API_KEY or GEMINI_API_KEY.",
    };
  }

  const modelName =
    process.env.GEMINI_MODEL ||
    process.env.AI_MODEL ||
    "gemini-flash-lite-latest";

  const systemPrompt = [
    "You are an expert technical recruiter and career advisor analyzing a job description.",
    ...CV_COMPARISON_GUARDRAILS,
    ...WORK_CONTEXT_GUARDRAILS,
  ].join(" ");

  const matchedWorkPreferences =
    job.workPreferences?.map((workPreference) => workPreference.name).filter(Boolean) ?? [];
  const matchedWorkPreferencesAttr =
    matchedWorkPreferences.length > 0
      ? ` matched_work_preferences="${matchedWorkPreferences.map((name) => escapeXmlAttr(name)).join(", ")}"`
      : "";
  const candidateWorkPreferences =
    activeWorkPreferences.map((workPreference) => workPreference.name).join("\n") ||
    "No active work preferences configured.";

  const userPrompt = [
    `<job_description title="${escapeXmlAttr(job.title)}" company="${escapeXmlAttr(job.company ?? "")}"${matchedWorkPreferencesAttr}>`,
    sanitizeXmlBlockContent(job.description),
    `</job_description>`,
    "",
    `<candidate_work_preferences>`,
    sanitizeXmlBlockContent(candidateWorkPreferences),
    `</candidate_work_preferences>`,
    "",
    `<candidate_cvs>`,
    cvPromptSection,
    `</candidate_cvs>`,
  ].join("\n");

  try {
    const { object } = await generateObjectWithFallback({
      apiKey,
      modelName,
      schema: JobAnalysisSchema,
      system: systemPrompt,
      prompt: userPrompt,
      maxRetries: 3,
    });

    // Validate that recommendedCvId matches one of the provided CV UUIDs
    const validCvIds = new Set(cvVersions.map((cv) => cv.id));
    const safeRecommendedCvId =
      object.recommendedCvId && validCvIds.has(object.recommendedCvId)
        ? object.recommendedCvId
        : null;

    const savedAnalysis = await prisma.jobAnalysis.upsert({
      where: { jobId: job.id },
      create: {
        jobId: job.id,
        summary: object.summary,
        requiredSkills: object.requiredSkills,
        seniority: object.seniority,
        location: object.location,
        workMode: object.workMode,
        compensation: object.compensation,
        workPreferenceDiff: object.workPreferenceDiff,
        recommendedCvId: safeRecommendedCvId,
        cvMatchReason: cvVersions.length > 0 ? object.cvMatchReason : null,
        cvMatchStrengths: cvVersions.length > 0 ? object.cvMatchStrengths : [],
        cvMatchGaps: cvVersions.length > 0 ? object.cvMatchGaps : [],
        descriptionHash,
        comparedCvHash,
        workPreferencesHash,
        analyzedAt: new Date(),
      },
      update: {
        summary: object.summary,
        requiredSkills: object.requiredSkills,
        seniority: object.seniority,
        location: object.location,
        workMode: object.workMode,
        compensation: object.compensation,
        workPreferenceDiff: object.workPreferenceDiff,
        recommendedCvId: safeRecommendedCvId,
        cvMatchReason: cvVersions.length > 0 ? object.cvMatchReason : null,
        cvMatchStrengths: cvVersions.length > 0 ? object.cvMatchStrengths : [],
        cvMatchGaps: cvVersions.length > 0 ? object.cvMatchGaps : [],
        descriptionHash,
        comparedCvHash,
        workPreferencesHash,
        analyzedAt: new Date(),
      },
      include: {
        recommendedCv: {
          select: { id: true, label: true },
        },
      },
    });

    revalidatePath("/");
    return { ok: true, analysis: savedAnalysis };
  } catch (error) {
    console.error("AI job analysis failed:", error);
    return {
      ok: false,
      error: friendlyAiError(error, "AI analysis failed"),
    };
  }
}
