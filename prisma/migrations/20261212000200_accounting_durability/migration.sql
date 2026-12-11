-- RC muhasebe dayanıklılığı (rc/accounting-durability).
-- Yalnızca EKLEME: mevcut tablo/kolon/satır DEĞİŞTİRİLMEZ, veri silinmez/taşınmaz,
-- mevcut fatura numaraları yeniden numaralandırılmaz.
--
--  1) accounting_jobs        — ödeme/iade sonrası muhasebe işinin kalıcı takibi (outbox)
--  2) invoice_number_counters — yarışsız fatura numarası (önek başına kilitli sayaç satırı)
--  3) invoices.einvoice_provider — e-belge sonucunu kaydeden sağlayıcı (yeni kayıtlar; eski = NULL)
--  4) invoices.refund_id     — iade faturası ↔ iade kaydı (iade başına tek belge, UNIQUE)
--  5) Kısmi tekil indeksler (sipariş başına tek aktif satış faturası / hakediş / gelir / mutabakat)
--
-- UYGULAMADAN ÖNCE: scripts/accounting-duplicates-precheck.sql (salt okunur) çalıştırılmalı.
-- Ayrıntı: docs/kb/03-muhasebe-ve-fatura.md › "Çift kayıt koruması".
--
-- Mevcut çift kayıt davranışı: 5. bölüm her indeks için önce çift kayıt sayar.
--  - Çift yoksa indeks TÜM satırlar için oluşturulur.
--  - Çift varsa migration BAŞARISIZ OLMAZ; WARNING yazar ve indeksi, çakışan
--    eski satırların id'lerini predikattan HARİÇ tutarak kurar
--    (… AND id <> ALL('{…}'::uuid[])). Saat/zaman dilimine bağlı değildir.
--    Eski çiftler olduğu gibi kalır (silinmez/değiştirilmez); temizlik ayrı, onaylı iştir.
--    Hariç tutulan siparişlerde yeni kayıt, uygulama kodundaki sipariş satır kilidi +
--    mevcut kayıt kontrolüyle engellenir (DB indeksi bu siparişleri kapsamaz).
--
-- Rollback politikası (2026-12-08 kararıyla aynı): finansal kayıtlar uygulama
-- rollback'inin parçası olarak SİLİNMEZ. Eski kod yeni tablo/kolonları kullanmaz;
-- kısmi indeksler eski kodun normal akışında çakışma üretmez (eski kod da aynı
-- sipariş için ikinci aktif kayıt açmamaya çalışır; yarışta artık DB reddeder).
--
-- Kilit güvenliği: tek transaction; lock_timeout 5 sn. İndeksler CONCURRENTLY
-- değildir (transaction içinde olamaz); ilgili tablolar küçüktür (production'da
-- onlarca satır), yazma kilidi milisaniyeler sürer.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
CREATE TYPE "AccountingJobKind" AS ENUM ('sale', 'refund');

-- CreateEnum
CREATE TYPE "AccountingJobStatus" AS ENUM ('pending', 'processing', 'succeeded', 'failed', 'manual_review');

-- AlterTable (yalnızca nullable kolon ekleme; mevcut satırlar NULL kalır)
ALTER TABLE "invoices" ADD COLUMN     "einvoice_provider" TEXT,
ADD COLUMN     "refund_id" UUID;

-- CreateTable
CREATE TABLE "accounting_jobs" (
    "id" UUID NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "kind" "AccountingJobKind" NOT NULL,
    "order_id" UUID NOT NULL,
    "refund_id" UUID,
    "status" "AccountingJobStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMP(3),
    "last_error" TEXT,
    "manual_review_reason" TEXT,
    "steps" JSONB NOT NULL DEFAULT '{}',
    "invoice_id" UUID,
    "source" TEXT NOT NULL DEFAULT 'fulfillment',
    "resolved_at" TIMESTAMP(3),
    "resolved_by" TEXT,
    "resolution_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounting_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_number_counters" (
    "prefix" TEXT NOT NULL,
    "last_number" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_number_counters_pkey" PRIMARY KEY ("prefix")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounting_jobs_dedupe_key_key" ON "accounting_jobs"("dedupe_key");

-- CreateIndex
CREATE INDEX "accounting_jobs_status_next_attempt_at_idx" ON "accounting_jobs"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "accounting_jobs_order_id_idx" ON "accounting_jobs"("order_id");

-- CreateIndex
CREATE INDEX "accounting_jobs_refund_id_idx" ON "accounting_jobs"("refund_id");

-- CreateIndex (yeni kolon; mevcut satırların hepsi NULL → çakışma olamaz)
CREATE UNIQUE INDEX "invoices_refund_id_key" ON "invoices"("refund_id");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "payment_refunds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_jobs" ADD CONSTRAINT "accounting_jobs_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_jobs" ADD CONSTRAINT "accounting_jobs_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "payment_refunds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- BEGIN accounting-dedupe-indexes
-- Kısmi tekil indeksler. Prisma şemasında ifade edilemez (Prisma 6 kısmi indeksleri
-- yok sayar; `migrate diff` fark göstermez). Blok idempotenttir: indeks varsa atlanır.
-- Entegrasyon testi (lib/accounting/durability.integration.test.ts) bu bloğu
-- `prisma db push` ile kurulan veritabanında da çalıştırır.
DO $accounting_dedupe$
DECLARE
  spec text[];
  specs text[] := ARRAY[
    ARRAY['invoices_one_active_sale_per_order', 'invoices', $p$type <> 'credit_note' AND status <> 'cancelled'$p$],
    ARRAY['organizer_payouts_one_active_per_order', 'organizer_payouts', $p$status <> 'cancelled'$p$],
    ARRAY['revenue_recognitions_one_active_per_order', 'revenue_recognitions', $p$status <> 'reversed'$p$],
    ARRAY['payment_reconciliations_one_per_order', 'payment_reconciliations', $p$order_id IS NOT NULL$p$]
  ];
  dup integer;
  excluded text;
BEGIN
  FOREACH spec SLICE 1 IN ARRAY specs LOOP
    IF to_regclass(quote_ident(spec[1])) IS NOT NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format(
      'SELECT count(*) FROM (SELECT order_id FROM %I WHERE %s GROUP BY order_id HAVING count(*) > 1) d',
      spec[2], spec[3]
    ) INTO dup;
    IF dup = 0 THEN
      EXECUTE format('CREATE UNIQUE INDEX %I ON %I (order_id) WHERE %s', spec[1], spec[2], spec[3]);
    ELSE
      -- Çakışan gruplardaki TÜM aktif satırların id'leri predikattan hariç tutulur
      EXECUTE format(
        'SELECT ''{'' || string_agg(t.id::text, '','' ORDER BY t.id) || ''}'' FROM %1$I t
           WHERE (%2$s) AND t.order_id IN (
             SELECT order_id FROM %1$I WHERE %2$s GROUP BY order_id HAVING count(*) > 1)',
        spec[2], spec[3]
      ) INTO excluded;
      RAISE WARNING 'accounting-dedupe: % tablosunda % sipariş için çift aktif kayıt var; % bu eski satırları (%) hariç tutarak kuruldu. Satırlar değiştirilmedi — scripts/accounting-duplicates-precheck.sql ile inceleyin.',
        spec[2], dup, spec[1], excluded;
      EXECUTE format(
        'CREATE UNIQUE INDEX %I ON %I (order_id) WHERE (%s) AND id <> ALL (%L::uuid[])',
        spec[1], spec[2], spec[3], excluded
      );
    END IF;
  END LOOP;
END
$accounting_dedupe$;
-- END accounting-dedupe-indexes

COMMIT;
