# Auth session revocation — production release runbook

Migration: `20261207000000_auth_session_revocation`
SHA-256: `8bc4a43a63e518ad5b3adc215721fc0e9a0fb128dc6b7735dd40a21afc12c831`
Kod: `origin/fix/session-revocation` @ `1303e85` (güncel main ile birleşik)
Prisma: 6.19.3 · Neon projesi `wandering-cake-65664818`, production dalı `br-flat-mud-asoz5fcu` (PG 18.7)

## Doğrulananlar (2026-12-10)

- Production'da bekleyen tek migration bu; tablo ve kolon henüz yok.
- Production kopyası geçici Neon dalında hatasız uygulandı (sonra silindi, production'a uygulanmadı).
- `neondb_owner` ile oluşturulan tablo, varsayılan yetkilerle `biletfeed_app`'e SELECT/INSERT/UPDATE/DELETE açıyor; `biletfeed_app` ile yazma denendi.
- 4.447 kullanıcının hiçbirinde `sessions_valid_after` yok → mevcut oturumlar geçerli kalır.
- Migration yalnızca eklemeli; `lock_timeout 5s`, `statement_timeout 60s`, tek transaction.
- TypeScript 0 hata · Vitest 587/587 · `next build` başarılı.
- Staging'de 12 gerçek Auth senaryosu geçti (Apple girişi hariç).

## Sıra (değiştirme)

`npm run build`, Vercel Production build'inde `prisma migrate deploy` çalıştırır ve production'da yalnızca runtime rolü (`biletfeed_app`) tanımlıdır. Bu rol `users` tablosunu değiştiremez. **Önce migration, sonra merge.**

1. **Geri yükleme noktası:** Neon Console → production dalı → zamanı not et (PITR 7 gün açık).
2. **Migration (owner bağlantısı, yerel terminal):** Owner bağlantı adresi hiçbir dosyaya veya Vercel'e yazılmaz; yalnızca bu komutun ortamında kullanılır.

   ```bash
   git fetch origin && git checkout --detach origin/fix/session-revocation
   read -rs MIGRATE_URL   # Neon Console → production → neondb_owner, DOĞRUDAN (non-pooler) adres; ekrana yazılmaz
   DATABASE_URL="$MIGRATE_URL" npx prisma migrate status
   DATABASE_URL="$MIGRATE_URL" npx prisma migrate deploy
   unset MIGRATE_URL
   ```

   `migrate status` yalnızca `20261207000000_auth_session_revocation`'ı bekleyen olarak göstermeli. Başka bir migration görünürse **durdur**.
   `20260701180000_event_feed_ecosystem` için checksum uyarısı beklenir (Temmuz'da dosya uygulandıktan sonra düzenlenmiş); `migrate deploy`'u durdurmaz.
3. **Doğrulama (salt okunur):** tablo + kolon var, `_prisma_migrations`'ta kayıt var, `biletfeed_app` yetkileri var.
4. **Merge:** `fix/session-revocation` → `main`. Production build'i `migrate deploy`'da bekleyen migration görmez.
5. **Production doğrulama:** test hesabıyla giriş, çıkış, tüm cihazlardan çıkış, iptal edilmiş çerez reddi.

## Geri dönüş

Uygulanmış bu migration geri alınmaz. Oturum iptal kayıtları (`auth_session_revocations`) ve kullanıcı kesme zamanları (`users.sessions_valid_after`) güvenlik verisidir; silinmez.

Öncelik sırası:

1. **Forward-fix:** Hata, oturum iptal kontrolünü koruyan bir kod düzeltmesiyle giderilir (yeni commit → Preview → test → Production).
2. **Kontrollü bakım modu:** Forward-fix hazırlanana kadar etkilenen yüzey bakım moduna alınır; iptal kontrolü devre dışı bırakılmaz.
3. **Telafi migration'ı (yalnızca şema geri dönüşü gerçekten zorunluysa):** Ayrı onayla, mevcut güvenlik verisini koruyan yeni bir migration hazırlanır ve normal `migrate deploy` ile uygulanır.

Yapılmayacaklar:

- `DROP TABLE auth_session_revocations` / `ALTER TABLE users DROP COLUMN sessions_valid_after`.
- Başarıyla uygulanmış migration için `prisma migrate resolve --rolled-back`.
- `_prisma_migrations` tablosuna elle INSERT/UPDATE.
- Migration öncesi bir deployment'a doğrudan dönmek: eski kod iptal tablosunu okumaz, iptal edilmiş oturumlar yeniden geçerli olur.
- `SESSION_REVOCATION_FIREBASE_CHECK=off` ile rollback: bu yalnızca Firebase kesintisinde, ayrı kararla kullanılacak acil durum anahtarıdır; Firebase kaynaklı iptal güvenliğini kaldırır.

Ayrı onay gerektirenler: toplu oturum iptali, `NEXTAUTH_SECRET` (signing secret) rotasyonu, telafi migration'ı, production restore.

## Açık

- Apple ile giriş testi.
- İptal edilmiş token ile oturum açma denemesinde yanıt `SESSION_REVOKED` yerine genel 401 (güvenlik doğru, mesaj genel).
- Staging'de bu migration `_prisma_migrations`'ta kayıtlı değil (şema birebir aynı).
