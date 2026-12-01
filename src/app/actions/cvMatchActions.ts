"use server";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { verifyAuth } from "@/lib/auth";
import { friendlyAiError } from "@/lib/ai-error";
import { generateObjectWithFallback } from "@/lib/ai-model-fallback";
import { MAX_JOB_DESCRIPTION_LENGTH } from "@/lib/job-source";
import {
  CV_COMPARISON_GUARDRAILS,
  CvComparisonSchemaFields,
  WORK_CONTEXT_GUARDRAILS,
  WorkContextSchemaFields,
  formatCandidateCvsPromptSection,
  sanitizeXmlBlockContent,
} from "@/lib/cv-comparison";

const DescriptionInputSchema = z
  .string()
  .trim()
  .min(1, "Please paste a job description to match against your CVs.")
  .max(
    MAX_JOB_DESCRIPTION_LENGTH,
    `Job description must be at most ${MAX_JOB_DESCRIPTION_LENGTH.toLocaleString()} characters.`
  );

const CvMatchSchema = z.object({
  ...WorkContextSchemaFields,
  ...CvComparisonSchemaFields,
});

export interface MatchedCvInfo {
  id: string;
  label: string;
  originalFilename: string;
}

export interface CvMatchResult {
  recommendedCv: MatchedCvInfo | null;
  cvMatchReason: string;
  cvMatchStrengths: string[];
  cvMatchGaps: string[];
  workMode?: string | null;
  location?: string | null;
  workPreferenceDiff?: string | null;
}

export type MatchCvResponse =
  | { ok: true; result: CvMatchResult }
  | { ok: false; error: string };

export async function matchCvToJobText(
  description: string
): Promise<MatchCvResponse> {
  await verifyAuth();

  const parsedInput = DescriptionInputSchema.safeParse(description);
  if (!parsedInput.success) {
    return {
      ok: false,
      error:
        parsedInput.error.issues[0]?.message ??
        "Please paste a valid job description.",
    };
  }

  const [cvVersions, activeWorkPreferences] = await Promise.all([
    prisma.cvVersion.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        label: true,
        originalFilename: true,
        extractedText: true,
      },
    }),
    prisma.workPreference.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { name: true },
    }),
  ]);

  if (cvVersions.length === 0) {
    return {
      ok: false,
      error:
        "No CV versions found. Upload at least one CV in Settings -> CV Library.",
    };
  }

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

  const cvPromptSection = formatCandidateCvsPromptSection(cvVersions);
  const candidateWorkPreferences =
    activeWorkPreferences.map((wp) => wp.name).join("\n") ||
    "No active work preferences configured.";

  const systemPrompt = [
    "You are an expert technical recruiter and career advisor comparing a job description against a candidate's CV versions.",
    ...CV_COMPARISON_GUARDRAILS,
    ...WORK_CONTEXT_GUARDRAILS,
  ].join(" ");

  const userPrompt = [
    `<job_description>`,
    sanitizeXmlBlockContent(parsedInput.data),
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
      schema: CvMatchSchema,
      system: systemPrompt,
      prompt: userPrompt,
      maxRetries: 3,
    });

    const cvById = new Map(
      cvVersions.map((cv) => [
        cv.id,
        {
          id: cv.id,
          label: cv.label,
          originalFilename: cv.originalFilename,
        },
      ])
    );

    const recommendedCv =
      object.recommendedCvId && cvById.has(object.recommendedCvId)
        ? (cvById.get(object.recommendedCvId) ?? null)
        : null;

    return {
      ok: true,
      result: {
        recommendedCv,
        cvMatchReason:
          object.cvMatchReason ??
          "None of the saved CVs clearly matched this job description.",
        cvMatchStrengths: recommendedCv ? object.cvMatchStrengths : [],
        cvMatchGaps: recommendedCv ? object.cvMatchGaps : [],
        workMode: object.workMode ?? null,
        location: object.location ?? null,
        workPreferenceDiff: object.workPreferenceDiff ?? null,
      },
    };
  } catch (error) {
    console.error("CV match failed:", error);
    return {
      ok: false,
      error: friendlyAiError(error, "CV match failed"),
    };
  }
}
