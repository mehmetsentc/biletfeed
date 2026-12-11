-- GÖREV 03.1 — Production finansal veri denetimi (SALT OKUNUR).
-- Canlı şemaya (83f6044, 38 migration) göre yazıldı: payment_captures /
-- payment_refunds production'da YOKTUR; bu dosya onları kullanmaz.
--
-- Kurallar:
--  * Yalnızca okuma yetkili bir rolle çalıştırın (ör. Neon'da SELECT yetkili
--    ayrı rol). Dosya kendi transaction'ını READ ONLY açar ve ROLLBACK ile biter.
--  * Kişisel veri SEÇİLMEZ: e-posta, ad, telefon, TCKN, IBAN, hesap sahibi yok.
--    Yalnızca kimlik (uuid), tutar, durum, tarih.
--  * Gerçek siparişe müdahale yok: UPDATE/DELETE/INSERT yok.
--  * Çalıştırma: psql "<SALT_OKUNUR_BAĞLANTI>" -v ON_ERROR_STOP=1 -f scripts/audit/prod-finance-readonly.sql
--    Bağlantı adresini sohbet/commit içine yazmayın.

BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';

\echo '== 0. Ortam ve migration geçmişi'
SELECT version();
SELECT count(*) AS migration_count,
       count(*) FILTER (WHERE finished_at IS NULL) AS unfinished,
       count(*) FILTER (WHERE rolled_back_at IS NOT NULL) AS rolled_back
FROM _prisma_migrations;
SELECT migration_name, left(checksum, 12) AS checksum12, finished_at, rolled_back_at
FROM _prisma_migrations ORDER BY started_at DESC LIMIT 5;
-- Beklenen: 38 kayıt, unfinished=0, rolled_back=0, son kayıt 20260916150000_invitation_only_ticket_type.
SELECT to_regclass('public.payment_captures') AS g02_captures,
       to_regclass('public.provider_recon_runs') AS g03_runs;   -- ikisi de NULL olmalı

\echo '== 1. Ödenmiş ama geçerli bileti olmayan siparişler'
SELECT o.id, o.total, o.payment_provider, o.paid_at,
       count(t.id) FILTER (WHERE t.deleted_at IS NULL AND t.status IN ('VALID','USED')) AS active_tickets,
       count(t.id) AS all_tickets
FROM orders o
LEFT JOIN purchased_tickets t ON t.order_id = o.id
WHERE o.status = 'paid' AND o.deleted_at IS NULL AND o.total > 0
GROUP BY o.id
HAVING count(t.id) FILTER (WHERE t.deleted_at IS NULL AND t.status IN ('VALID','USED')) = 0
ORDER BY o.paid_at DESC NULLS LAST LIMIT 200;

\echo '== 2. Sağlayıcı ödeme kimliği olan ama iptal/bekleyen siparişler (tahsil edilmiş olabilir)'
SELECT o.id, o.status, o.total, o.payment_provider, o.created_at, o.paid_at
FROM orders o
WHERE o.payment_id IS NOT NULL AND o.status IN ('cancelled','pending') AND o.total > 0
ORDER BY o.created_at DESC LIMIT 200;

\echo '== 3. Aynı sağlayıcı ödeme kimliği birden fazla siparişte'
SELECT o.payment_provider, o.payment_id, count(*) AS orders, array_agg(o.id) AS order_ids
FROM orders o
WHERE o.payment_id IS NOT NULL
GROUP BY o.payment_provider, o.payment_id
HAVING count(*) > 1;

\echo '== 4. Birden fazla tamamlanmış transaction kaydı olan siparişler (çift tahsilat şüphesi)'
SELECT tr.order_id, count(*) AS completed_tx, sum(tr.amount) AS tx_sum, min(o.total) AS order_total
FROM transactions tr JOIN orders o ON o.id = tr.order_id
WHERE tr.deleted_at IS NULL AND tr.status = 'completed'
GROUP BY tr.order_id HAVING count(*) > 1;

\echo '== 5. Ödenmiş iyzico siparişinde eksik paymentId / checkout token (iade kalemi bulunamaz)'
SELECT count(*) FILTER (WHERE o.payment_id IS NULL) AS missing_payment_id,
       count(*) FILTER (WHERE o.payment_session_id IS NULL) AS missing_checkout_token,
       count(*) AS paid_iyzico_orders
FROM orders o
WHERE o.payment_provider = 'iyzico' AND o.status IN ('paid','refunded') AND o.deleted_at IS NULL;
-- Not: paymentTransactionId production'da saklanmaz; kalem sayısı yalnızca
-- iyzico'dan (CheckoutForm sonucu / raporlama) öğrenilebilir.

\echo '== 6. Çok bilet türlü (çok kalemli iyzico ödemesi) ödenmiş siparişler'
SELECT count(*) AS multi_item_paid_orders
FROM (SELECT oi.order_id FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.status = 'paid' AND o.payment_provider = 'iyzico'
      GROUP BY oi.order_id HAVING count(DISTINCT oi.ticket_type_id) > 1) x;

\echo '== 7. İade/iptal geçmişi: kısmi iade sonrası hâlâ ödenmiş görünen siparişler'
SELECT o.id, o.status, o.total,
       count(*) FILTER (WHERE t.status = 'REFUNDED') AS refunded_tickets,
       count(*) FILTER (WHERE t.status = 'CANCELLED') AS cancelled_tickets,
       count(*) FILTER (WHERE t.status IN ('VALID','USED') AND t.deleted_at IS NULL) AS active_tickets,
       count(*) AS all_tickets
FROM orders o JOIN purchased_tickets t ON t.order_id = o.id
GROUP BY o.id
HAVING count(*) FILTER (WHERE t.status IN ('REFUNDED','CANCELLED')) > 0
ORDER BY o.updated_at DESC LIMIT 200;

\echo '== 8. Banka iade talepleri (bekleyen / gönderilmiş, tutar > sipariş)'
SELECT b.status, count(*) AS n, sum(b.amount) AS total_amount
FROM bank_refund_requests b GROUP BY b.status;
SELECT b.order_id, sum(b.amount) AS bank_refunds, min(o.total) AS order_total
FROM bank_refund_requests b JOIN orders o ON o.id = b.order_id
WHERE b.status <> 'cancelled'
GROUP BY b.order_id HAVING sum(b.amount) > min(o.total) + 0.009;

\echo '== 9. Audit log iade kayıtları (belirsiz sonuç dahil)'
SELECT action, count(*) AS n, max(created_at) AS last_at
FROM accounting_audit_logs
WHERE action LIKE 'refund.%' GROUP BY action ORDER BY n DESC;

\echo '== 10. Float yuvarlama: kuruş katı olmayan tutarlar'
SELECT 'orders.total' AS field, count(*) AS n FROM orders
WHERE abs(total * 100 - round((total * 100)::numeric)::float8) > 1e-6
UNION ALL
SELECT 'transactions.amount', count(*) FROM transactions
WHERE abs(amount * 100 - round((amount * 100)::numeric)::float8) > 1e-6
UNION ALL
SELECT 'bank_refund_requests.amount', count(*) FROM bank_refund_requests
WHERE abs(amount * 100 - round((amount * 100)::numeric)::float8) > 1e-6;

\echo '== 11. Sipariş toplamı ↔ tamamlanmış transaction toplamı farkı (kuruş)'
SELECT o.id, o.total, sum(tr.amount) AS tx_sum,
       round((o.total * 100)::numeric) - round((sum(tr.amount) * 100)::numeric) AS diff_minor
FROM orders o JOIN transactions tr ON tr.order_id = o.id AND tr.status = 'completed' AND tr.deleted_at IS NULL
WHERE o.status = 'paid'
GROUP BY o.id
HAVING round((o.total * 100)::numeric) <> round((sum(tr.amount) * 100)::numeric)
LIMIT 200;

\echo '== 12. Mevcut mutabakat tablosu (payment_reconciliations) uyuşmazlıkları'
SELECT status, count(*) AS n FROM payment_reconciliations GROUP BY status;

-- Kapsam dışı (SQL ile yapılamaz): "sağlayıcıda olup yerelde olmayan işlem".
-- Bu, iyzico raporlama API'si ile GÖREV 03 dry_run mutabakatı gerektirir.

ROLLBACK;
