/*
  Warnings:

  - A unique constraint covering the columns `[queueId,number]` on the table `Ticket` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "Queue" ADD COLUMN     "nextTicketNumber" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "number" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_queueId_number_key" ON "Ticket"("queueId", "number");
