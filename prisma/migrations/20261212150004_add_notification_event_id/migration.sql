-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "event_id" UUID;

-- CreateIndex
CREATE INDEX "notifications_event_id_created_at_idx" ON "notifications"("event_id", "created_at");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
