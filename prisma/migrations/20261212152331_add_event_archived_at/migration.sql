-- AlterTable
ALTER TABLE "events" ADD COLUMN     "archived_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "events_archived_at_created_at_idx" ON "events"("archived_at", "created_at");
