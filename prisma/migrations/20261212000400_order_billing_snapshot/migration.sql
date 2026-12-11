-- Sipariş bazında fatura bilgisi anlık görüntüsü (R11 devamı).
-- Yalnızca EKLEME: NULL kabul eden tek kolon; mevcut veri değiştirilmez,
-- geri doldurma (backfill) yapılmaz. NULL = bu migration'dan önceki (legacy)
-- sipariş; muhasebe bu durumda kullanıcı fatura profiline düşer.
--
-- Kilit: NULL kabul eden, varsayılansız kolon eklemek PostgreSQL'de yalnız
-- katalog değişikliğidir (tablo yeniden yazılmaz); ACCESS EXCLUSIVE kilidi
-- kısa sürer. lock_timeout ile en çok 5 sn beklenir, alınamazsa geri alınır.
-- IF NOT EXISTS: yanlışlıkla ikinci kez uygulanırsa hata vermeden geçer.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "billing_snapshot" JSONB;

COMMIT;
