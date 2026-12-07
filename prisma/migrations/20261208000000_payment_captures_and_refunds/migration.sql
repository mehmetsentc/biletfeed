-- GÖREV 02: ödeme tahsilat ve iade defteri tabloları.
-- Yalnızca EKLEME: mevcut tablo/kolon değiştirilmez, veri silinmez/taşınmaz.
-- Geri alma (yalnızca tablolar boşken veya veri dışa aktarıldıktan sonra):
--   DROP TABLE "payment_refunds"; DROP TABLE "payment_captures";
--   DROP TYPE "PaymentRefundStatus"; DROP TYPE "PaymentCaptureStatus";
--   ve _prisma_migrations tablosundan bu migration satırı silinir.

-- CreateEnum
CREATE TYPE "PaymentCaptureStatus" AS ENUM ('captured', 'fulfilled', 'refund_required', 'manual_review', 'refunded', 'resolved');

-- CreateEnum
CREATE TYPE "PaymentRefundStatus" AS ENUM ('pending', 'processing', 'succeeded', 'failed', 'unknown', 'manual_review');

-- CreateTable
CREATE TABLE "payment_captures" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_payment_id" TEXT NOT NULL,
    "amount" DOUBLE PRECISION,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "status" "PaymentCaptureStatus" NOT NULL DEFAULT 'captured',
    "reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "source" TEXT NOT NULL DEFAULT 'callback',
    "resolved_at" TIMESTAMP(3),
    "resolved_by" TEXT,
    "resolution_note" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_captures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_refunds" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "capture_id" UUID,
    "provider" TEXT NOT NULL,
    "provider_payment_id" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "status" "PaymentRefundStatus" NOT NULL DEFAULT 'pending',
    "ticket_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reason" TEXT,
    "requested_by" TEXT,
    "requested_by_role" TEXT,
    "provider_refund_id" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "provider_response" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_checked_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "resolved_by" TEXT,
    "resolution_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_captures_order_id_idx" ON "payment_captures"("order_id");

-- CreateIndex
CREATE INDEX "payment_captures_status_idx" ON "payment_captures"("status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_captures_provider_provider_payment_id_key" ON "payment_captures"("provider", "provider_payment_id");

-- CreateIndex
CREATE INDEX "payment_refunds_order_id_idx" ON "payment_refunds"("order_id");

-- CreateIndex
CREATE INDEX "payment_refunds_status_idx" ON "payment_refunds"("status");

-- CreateIndex
CREATE INDEX "payment_refunds_capture_id_idx" ON "payment_refunds"("capture_id");

-- AddForeignKey
ALTER TABLE "payment_captures" ADD CONSTRAINT "payment_captures_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_capture_id_fkey" FOREIGN KEY ("capture_id") REFERENCES "payment_captures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

