-- Additive migration: preserve every existing queue/ticket; no ownership backfill.
CREATE TABLE "GuestSession" (
  "id" UUID NOT NULL,
  "tokenHash" CHAR(64) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GuestSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GuestSession_tokenHash_key" ON "GuestSession"("tokenHash");
CREATE INDEX "GuestSession_expiresAt_idx" ON "GuestSession"("expiresAt");
ALTER TABLE "Ticket" ADD COLUMN "guestSessionId" UUID;
CREATE INDEX "Ticket_guestSessionId_idx" ON "Ticket"("guestSessionId");
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_guestSessionId_fkey"
  FOREIGN KEY ("guestSessionId") REFERENCES "GuestSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
