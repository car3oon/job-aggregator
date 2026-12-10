-- Backfill existing expired offers (excluding APPLIED) into EXPIRED status
UPDATE "Job"
SET "applicationStatus" = 'EXPIRED'
WHERE "expiredAt" IS NOT NULL
  AND "applicationStatus" IN ('INBOX', 'SAVED', 'REJECTED');
