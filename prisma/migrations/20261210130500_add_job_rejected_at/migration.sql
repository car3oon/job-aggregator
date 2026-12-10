-- AlterTable
ALTER TABLE "Job" ADD COLUMN "rejectedAt" TIMESTAMP(3);

-- Conservatively backfill existing REJECTED rows so they receive a full retention period
UPDATE "Job"
SET "rejectedAt" = NOW()
WHERE "applicationStatus" = 'REJECTED'
  AND "rejectedAt" IS NULL;
