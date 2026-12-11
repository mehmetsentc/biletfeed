-- Muhasebe çift kayıt ön kontrolü — SALT OKUNUR.
--
-- prisma/migrations/20261212000200_accounting_durability UYGULANMADAN ÖNCE
-- çalıştırılmalıdır (production için: proje sahibi onayıyla, salt okunur rol/oturum).
-- Hiçbir satırı değiştirmez: oturum READ ONLY açılır ve ROLLBACK ile kapanır.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/accounting-duplicates-precheck.sql
--
-- Yorumlama:
--  - Tüm "duplicate" sorguları 0 satır dönerse migration kısmi tekil indeksleri
--    TÜM satırlar için kurar.
--  - Satır dönerse migration yine BAŞARISIZ OLMAZ; ilgili indeksi yalnızca migration
--    anından sonraki satırlar için kurar (WARNING yazar). Dönen satırlar elle
--    incelenmeli; silme/iptal kararı ayrı ve onaylıdır (bu betik hiçbir şeyi düzeltmez).
--  - Ayrıntı: docs/kb/03-muhasebe-ve-fatura.md › "Çift kayıt koruması".

BEGIN TRANSACTION READ ONLY;

\echo '1) Sipariş başına birden fazla AKTİF satış faturası (type <> credit_note, status <> cancelled)'
SELECT i.order_id, count(*) AS adet,
       string_agg(i.invoice_number || ' [' || i.status || '/' || i.type || ' ' || to_char(i.created_at, 'YYYY-MM-DD HH24:MI') || ']', ', ' ORDER BY i.created_at) AS faturalar
FROM invoices i
WHERE i.type <> 'credit_note' AND i.status <> 'cancelled'
GROUP BY i.order_id
HAVING count(*) > 1
ORDER BY adet DESC, i.order_id;

\echo '2) Bilgi: sipariş başına birden fazla satış faturası (iptaller DAHİL — indeks iptalleri saymaz)'
SELECT i.order_id, count(*) AS adet,
       string_agg(i.invoice_number || ' [' || i.status || ']', ', ' ORDER BY i.created_at) AS faturalar
FROM invoices i
WHERE i.type <> 'credit_note'
GROUP BY i.order_id
HAVING count(*) > 1
ORDER BY adet DESC, i.order_id;

\echo '3) Bilgi: sipariş başına birden fazla iade faturası (credit_note; eski kayıtlarda refund_id yok)'
SELECT i.order_id, count(*) AS adet,
       string_agg(i.invoice_number || ' [' || i.status || ']', ', ' ORDER BY i.created_at) AS iade_faturalari
FROM invoices i
WHERE i.type = 'credit_note'
GROUP BY i.order_id
HAVING count(*) > 1
ORDER BY adet DESC, i.order_id;

\echo '4) Sipariş başına birden fazla AKTİF hakediş (organizer_payouts, status <> cancelled)'
SELECT p.order_id, count(*) AS adet,
       string_agg(p.id::text || ' [' || p.status || ' net=' || p.net_amount || ']', ', ' ORDER BY p.created_at) AS hakedisler
FROM organizer_payouts p
WHERE p.status <> 'cancelled'
GROUP BY p.order_id
HAVING count(*) > 1
ORDER BY adet DESC, p.order_id;

\echo '5) Sipariş başına birden fazla AKTİF gelir kaydı (revenue_recognitions, status <> reversed)'
SELECT r.order_id, count(*) AS adet,
       string_agg(r.id::text || ' [' || r.status || ' ' || r.amount || ']', ', ' ORDER BY r.created_at) AS kayitlar
FROM revenue_recognitions r
WHERE r.status <> 'reversed'
GROUP BY r.order_id
HAVING count(*) > 1
ORDER BY adet DESC, r.order_id;

\echo '6) Sipariş başına birden fazla mutabakat kaydı (payment_reconciliations)'
SELECT m.order_id, count(*) AS adet,
       string_agg(m.id::text || ' [' || m.status || ']', ', ' ORDER BY m.created_at) AS kayitlar
FROM payment_reconciliations m
GROUP BY m.order_id
HAVING count(*) > 1
ORDER BY adet DESC, m.order_id;

\echo '7) Bilgi: fatura numarası sayacının başlayacağı değer (önek başına mevcut en büyük numara; numaralar DEĞİŞMEZ)'
SELECT substring(invoice_number FROM '^(BF[0-9]{4})') AS onek,
       count(*) AS adet,
       max(substring(invoice_number FROM '^BF[0-9]{4}([0-9]+)$')::bigint) AS en_buyuk_sira
FROM invoices
WHERE invoice_number ~ '^BF[0-9]{4}[0-9]+$'
GROUP BY 1
ORDER BY 1;

\echo '8) Bilgi: BF<yıl><sıra> biçimine uymayan fatura numaraları (sayaç bunları yok sayar)'
SELECT invoice_number, status, type, created_at
FROM invoices
WHERE invoice_number !~ '^BF[0-9]{4}[0-9]+$'
ORDER BY created_at;

ROLLBACK;
