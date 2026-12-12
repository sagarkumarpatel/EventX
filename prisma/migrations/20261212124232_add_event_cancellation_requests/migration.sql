-- CreateEnum
CREATE TYPE "EventCancellationRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "event_cancellation_requests" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "EventCancellationRequestStatus" NOT NULL DEFAULT 'PENDING',
    "admin_note" VARCHAR(500),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "event_cancellation_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_cancellation_requests_event_id_created_at_idx" ON "event_cancellation_requests"("event_id", "created_at");

-- CreateIndex
CREATE INDEX "event_cancellation_requests_status_created_at_idx" ON "event_cancellation_requests"("status", "created_at");

-- AddForeignKey
ALTER TABLE "event_cancellation_requests" ADD CONSTRAINT "event_cancellation_requests_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_cancellation_requests" ADD CONSTRAINT "event_cancellation_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_cancellation_requests" ADD CONSTRAINT "event_cancellation_requests_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
