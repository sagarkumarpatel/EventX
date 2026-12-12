-- CreateEnum
CREATE TYPE "OrganizerApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "organizer_applications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_name" VARCHAR(150) NOT NULL,
    "business_email" VARCHAR(255) NOT NULL,
    "contact_phone" VARCHAR(30) NOT NULL,
    "city" VARCHAR(100) NOT NULL,
    "website_url" VARCHAR(255),
    "tax_or_business_id" VARCHAR(64),
    "event_category" VARCHAR(80) NOT NULL,
    "description" TEXT NOT NULL,
    "status" "OrganizerApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "reviewed_by_id" UUID,
    "review_note" VARCHAR(500),
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizer_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organizer_applications_user_id_created_at_idx" ON "organizer_applications"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "organizer_applications_status_created_at_idx" ON "organizer_applications"("status", "created_at");

-- AddForeignKey
ALTER TABLE "organizer_applications" ADD CONSTRAINT "organizer_applications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizer_applications" ADD CONSTRAINT "organizer_applications_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Enforce at most one active PENDING organizer application per user
CREATE UNIQUE INDEX "organizer_applications_one_pending_per_user_idx"
ON "organizer_applications" ("user_id")
WHERE "status" = 'PENDING';
