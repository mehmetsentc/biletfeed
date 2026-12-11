-- GÖREV 03 — Sağlayıcı (iyzico) mutabakatı: çalıştırma geçmişi, checkpoint,
-- gözlenen sağlayıcı işlemleri, bulgular ve eşzamanlılık kilidi.
--
-- Güvenlik:
--  * Yalnızca YENİ tablo/enum/indeks oluşturur. Mevcut hiçbir tabloya
--    (orders, payment_captures, payment_refunds, ...) dokunmaz, FK eklemez →
--    sıcak tablolarda DDL kilidi yoktur.
--  * Tek transaction; kısa lock_timeout ile başka bir işlemi beklemez.
--  * Geri alma politikası: bu tablolar uygulama rollback'inde SİLİNMEZ
--    (finansal denetim kaydıdır). Eski kod bu tabloları okumaz; varlıkları
--    eski kodu etkilemez. Düzeltme yalnızca ileri yönlü migration ile.
--  * 20261208000000_payment_captures_and_refunds'a bağlıdır (sıra gereği
--    ondan sonra uygulanır) ama onun tablolarına FK içermez.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
CREATE TYPE "ProviderReconMode" AS ENUM ('dry_run', 'reconciliation', 'repair');

-- CreateEnum
CREATE TYPE "ProviderReconRunStatus" AS ENUM ('running', 'succeeded', 'partial', 'failed', 'aborted');

-- CreateEnum
CREATE TYPE "ProviderReconCheckpointStatus" AS ENUM ('pending', 'done', 'failed');

-- CreateEnum
CREATE TYPE "ProviderReconFindingStatus" AS ENUM ('open', 'acknowledged', 'resolved', 'ignored');

-- CreateEnum
CREATE TYPE "ProviderReconSeverity" AS ENUM ('info', 'warning', 'critical');

-- CreateTable
CREATE TABLE "provider_recon_runs" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "mode" "ProviderReconMode" NOT NULL,
    "scope_type" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "scope" JSONB NOT NULL DEFAULT '{}',
    "status" "ProviderReconRunStatus" NOT NULL DEFAULT 'running',
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "started_by" UUID,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeat_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "pages_fetched" INTEGER NOT NULL DEFAULT 0,
    "transactions_seen" INTEGER NOT NULL DEFAULT 0,
    "findings_count" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "error_message" TEXT,
    "summary" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "provider_recon_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_recon_checkpoints" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "business_date" TEXT NOT NULL,
    "last_page" INTEGER NOT NULL DEFAULT 0,
    "total_pages" INTEGER,
    "status" "ProviderReconCheckpointStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_recon_checkpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_transactions" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "transaction_type" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "payment_id" TEXT,
    "payment_tx_id" TEXT,
    "conversation_id" TEXT,
    "basket_id" TEXT,
    "amount_minor" INTEGER,
    "currency" TEXT,
    "provider_status" TEXT,
    "after_settlement" BOOLEAN,
    "transaction_date" TEXT,
    "business_date" TEXT NOT NULL,
    "first_seen_run_id" UUID,
    "last_seen_run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_recon_findings" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "ProviderReconSeverity" NOT NULL,
    "status" "ProviderReconFindingStatus" NOT NULL DEFAULT 'open',
    "fingerprint" TEXT NOT NULL,
    "order_id" UUID,
    "capture_id" UUID,
    "refund_id" UUID,
    "provider_payment_id" TEXT,
    "provider_tx_id" TEXT,
    "business_date" TEXT,
    "expected_minor" INTEGER,
    "actual_minor" INTEGER,
    "currency" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "first_run_id" UUID,
    "last_run_id" UUID,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMP(3),
    "resolution_note" TEXT,
    "evidence_ref" TEXT,

    CONSTRAINT "provider_recon_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_recon_locks" (
    "provider" TEXT NOT NULL,
    "run_id" UUID NOT NULL,
    "acquired_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeat_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_recon_locks_pkey" PRIMARY KEY ("provider")
);

-- CreateIndex
CREATE INDEX "provider_recon_runs_provider_status_idx" ON "provider_recon_runs"("provider", "status");

-- CreateIndex
CREATE INDEX "provider_recon_runs_scope_key_status_idx" ON "provider_recon_runs"("scope_key", "status");

-- CreateIndex
CREATE INDEX "provider_recon_runs_started_at_idx" ON "provider_recon_runs"("started_at");

-- CreateIndex
CREATE UNIQUE INDEX "provider_recon_checkpoints_run_id_business_date_key" ON "provider_recon_checkpoints"("run_id", "business_date");

-- CreateIndex
CREATE INDEX "provider_transactions_provider_payment_id_idx" ON "provider_transactions"("provider", "payment_id");

-- CreateIndex
CREATE INDEX "provider_transactions_provider_conversation_id_idx" ON "provider_transactions"("provider", "conversation_id");

-- CreateIndex
CREATE INDEX "provider_transactions_business_date_idx" ON "provider_transactions"("business_date");

-- CreateIndex
CREATE UNIQUE INDEX "provider_transactions_provider_transaction_type_transaction_key" ON "provider_transactions"("provider", "transaction_type", "transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "provider_recon_findings_fingerprint_key" ON "provider_recon_findings"("fingerprint");

-- CreateIndex
CREATE INDEX "provider_recon_findings_status_severity_idx" ON "provider_recon_findings"("status", "severity");

-- CreateIndex
CREATE INDEX "provider_recon_findings_type_status_idx" ON "provider_recon_findings"("type", "status");

-- CreateIndex
CREATE INDEX "provider_recon_findings_order_id_idx" ON "provider_recon_findings"("order_id");

-- CreateIndex
CREATE INDEX "provider_recon_findings_provider_payment_id_idx" ON "provider_recon_findings"("provider_payment_id");

-- CreateIndex
CREATE INDEX "provider_recon_findings_last_seen_at_idx" ON "provider_recon_findings"("last_seen_at");

-- AddForeignKey
ALTER TABLE "provider_recon_checkpoints" ADD CONSTRAINT "provider_recon_checkpoints_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "provider_recon_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


COMMIT;
