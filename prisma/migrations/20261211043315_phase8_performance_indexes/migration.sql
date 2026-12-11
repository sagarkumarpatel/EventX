-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateIndex
CREATE INDEX "bookings_user_id_status_created_at_idx" ON "bookings"("user_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "events_organizer_id_created_at_idx" ON "events"("organizer_id", "created_at");

-- CreateIndex
CREATE INDEX "events_organizer_id_status_created_at_idx" ON "events"("organizer_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "events_status_ends_at_starts_at_idx" ON "events"("status", "ends_at", "starts_at");

-- CreateIndex
CREATE INDEX "events_title_trgm_idx" ON "events" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "events_category_trgm_idx" ON "events" USING GIN ("category" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "notifications_user_id_status_created_at_idx" ON "notifications"("user_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "payments_user_id_status_created_at_idx" ON "payments"("user_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "venues_name_trgm_idx" ON "venues" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "venues_city_trgm_idx" ON "venues" USING GIN ("city" gin_trgm_ops);
