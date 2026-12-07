# BiletFeed — Karar Kaydı

Kalıcı teknik ve ürün kararları. Yeni karar en üste eklenir. Çelişkide en güncel, kullanıcı onaylı karar geçerlidir.

## 2026-12-07 — GÖREV 01.1 ekleri
- **`pgbouncer=true` korunur (resmi dokümandan bilinçli sapma).** Prisma, PgBouncer ≥1.21 için `pgbouncer=true` önermiyor (prepared statement desteği). Gerçek PgBouncer 1.22 (`pool_mode=transaction`, `max_prepared_statements=1000`) ile ölçüm: istemci→pooler soketleri koptuğunda (pooler yeniden başlatma — production'daki P1017'nin muhtemel kaynağı) varsayılan modda `create` 6/6 P1017'de kaldı, ham istemci 5 hata üretti; `pgbouncer=true` + politika ile okuma hiç hata vermedi, yazma/`$transaction` yalnızca ilk istekte P1017 verdi. Bedeli: prepared statement önbelleği kapalı (sorgu başına küçük ek maliyet). Sunucu tarafı backend kesintisinde PgBouncer hatayı istemciye yansıtmıyor (her iki mod da sorunsuz). Prisma'nın bu davranışı düzeltilirse yeniden değerlendirilecek.
- **Havuz temizliği yalnızca P1017'de, single-flight.** P1001 (ulaşılamıyor) için sonda ve okuma tekrarı yapılmaz: kapalı DB'ye yük ve connect_timeout kadar gecikme ekler.
- **Ödeme durum geçişleri satır kilidiyle.** `fulfillPaidOrder` ve `failPendingOrder` aynı `SELECT … FOR UPDATE` kilidini alır; durum kilit sonrası okunur.

## 2026-12-07 — DB bağlantı politikası (GÖREV 01)
- **Karar:** Prisma istemcisi `pgbouncer=true` ve `max_idle_connection_lifetime=60` ile kurulur (env'de açıkça verilmişse env geçerli). Bağlantı kopmasında (P1017/P1001) havuz `SELECT 1` sondalarıyla temizlenir; yalnızca okumalar bir kez yeniden denenir.
- **Kesin kural:** Yazma işlemleri ve `$transaction` (sipariş, ödeme, bilet, iade) **asla** otomatik yeniden denenmez. Tekrar, PSP'nin kendi callback tekrarına ve idempotent `fulfillPaidOrder`'a (satır kilidi + ödeme kimliği kontrolü) bırakılır.
- **P2024** (havuz dolu) yeniden denenmez; `connection_limit` / `pool_timeout` sorunu gizlemek için artırılmaz. Önce yanıt sonrası (fire-and-forget) ve sınırsız paralel DB işleri kaldırılır.
- **Gerekçe:** Prisma 6.19.3 varsayılan modda ölü bağlantıyı bazı işlemlerde havuzdan atmıyor (yerel ölçüm, `lib/db/prisma.integration.test.ts` BELGELEME testi). Neon pooler zaten PgBouncer transaction mode olduğundan `pgbouncer=true` doğru moddur.
- **Kural:** Sunucu bileşeni / ISR render'ı içinde `void` ile DB yazması yapılmaz; yanıt sonrası iş gerekiyorsa `after()` kullanılır, döngüde toplu bildirim sıralı veya sınırlı paralellikle yapılır.

## 2026-12-07 — Resmi marka renkleri
- Primary Neon Lime `#D9F61A` (orijinal logo dosyalarından), Brand Black `#000000`, Brand White `#FFFFFF`.
- `#DFFF00` eski/hatalı token; `#FF8A00` eski marka. Semantik (uyarı/durum) turuncu kullanımları otomatik değiştirilmez.
- Uygulama: ROADMAP GÖREV 05 (merkezi token sistemi; dosya bazında renk tanımı yok; WCAG kontrastı).

## 2026-12-07 — Proje hafızası
- Kalıcı talimatlar `docs/PROJECT_INSTRUCTIONS.md`; durum `STATUS.md`; plan `ROADMAP.md`; geçmiş `CHANGELOG.md`; teknik referans `docs/kb/`; kararlar bu dosya.
