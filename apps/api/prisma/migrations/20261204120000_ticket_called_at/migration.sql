-- Historical call times are unknown. Preserve all rows without backfilling.
ALTER TABLE "Ticket" ADD COLUMN "calledAt" TIMESTAMP(3);
