-- GÖREV 02 / 02.1: ödeme tahsilat ve iade defteri tabloları.
-- Yalnızca EKLEME: mevcut tablo/kolon değiştirilmez, veri silinmez/taşınmaz.
-- Tutarlar kuruş (INTEGER, minor unit) olarak tutulur.
--
-- Rollback politikası (kullanıcı kararı, 2026-12-08): finansal kayıtlar hiçbir
-- koşulda uygulama rollback'inin parçası olarak SİLİNMEZ. Uygulama önceki
-- deployment'a döndürülebilir; bu tablolar, enum'lar ve _prisma_migrations
-- kaydı korunur (eski kod bu tabloları kullanmaz). Düzeltme gerekirse ileri
-- yönlü, veri kaybı olmayan yeni migration yazılır.
--
-- Kilit güvenliği: tüm migration tek transaction'dır; başarısız olursa hiçbir
-- nesne oluşmaz. FOREIGN KEY eklemek "orders" tablosunda kısa süreli
-- SHARE ROW EXCLUSIVE kilidi ister (sipariş yazmalarını bekletir). lock_timeout
-- ile bu kilit en çok 5 sn beklenir; alınamazsa migration hata verip geri alınır
-- (uzun kilit kuyruğu oluşmaz). Yeni tablolar boş olduğundan FK doğrulaması anlıktır.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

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
    "amount_minor" INTEGER,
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
    "items" JSONB NOT NULL DEFAULT '[]',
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
    "amount_minor" INTEGER NOT NULL,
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

-- CreateTable
CREATE TABLE "payment_refund_items" (
    "id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "payment_transaction_id" TEXT NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "status" "PaymentRefundStatus" NOT NULL DEFAULT 'pending',
    "provider_refund_ref" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_refund_items_pkey" PRIMARY KEY ("id")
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

-- CreateIndex
CREATE INDEX "payment_refund_items_payment_transaction_id_idx" ON "payment_refund_items"("payment_transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refund_items_refund_id_payment_transaction_id_key" ON "payment_refund_items"("refund_id", "payment_transaction_id");

-- AddForeignKey
ALTER TABLE "payment_captures" ADD CONSTRAINT "payment_captures_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_capture_id_fkey" FOREIGN KEY ("capture_id") REFERENCES "payment_captures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_refund_items" ADD CONSTRAINT "payment_refund_items_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "payment_refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
