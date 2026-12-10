-- CreateEnum
CREATE TYPE "SeatStatus" AS ENUM ('AVAILABLE', 'HELD', 'BOOKED', 'BLOCKED');

-- CreateTable
CREATE TABLE "event_pricing_tiers" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "seat_category" VARCHAR(60) NOT NULL,
    "price_minor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "event_pricing_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_seats" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "venue_seat_id" UUID NOT NULL,
    "status" "SeatStatus" NOT NULL DEFAULT 'AVAILABLE',
    "price_minor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "held_by_booking_id" UUID,
    "hold_expires_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "event_seats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_pricing_tiers_event_id_idx" ON "event_pricing_tiers"("event_id");

-- CreateIndex
CREATE UNIQUE INDEX "event_pricing_tiers_event_id_seat_category_key" ON "event_pricing_tiers"("event_id", "seat_category");

-- CreateIndex
CREATE INDEX "event_seats_event_id_status_idx" ON "event_seats"("event_id", "status");

-- CreateIndex
CREATE INDEX "event_seats_status_hold_expires_at_idx" ON "event_seats"("status", "hold_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "event_seats_event_id_venue_seat_id_key" ON "event_seats"("event_id", "venue_seat_id");

-- AddForeignKey
ALTER TABLE "event_pricing_tiers" ADD CONSTRAINT "event_pricing_tiers_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_venue_seat_id_fkey" FOREIGN KEY ("venue_seat_id") REFERENCES "venue_seats"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
