# FAZ 4 — A/B veri izolasyonu testi (yalnız yerel)

İki sentetik kullanıcı (A, B) ile profil, bilet, QR, PDF, görsel, sipariş,
bildirim, favori, takip, destek, aktarım ve oturum iptali izolasyonunu gerçek
uygulama sunucusuna karşı doğrular. Production, staging, Firebase, e-posta veya
ödeme sağlayıcısına dokunmaz.

Korumalar: `seed.ts` yalnız `localhost` / `127.0.0.1` veritabanını ve
`local-faz4-ab-only-` önekli yerel sırrı kabul eder; aksi hâlde durur.
`ab.mjs` yalnız `http://localhost:3401` adresine istek atar ve token
değerlerini yazdırmaz.

```bash
# 1) Boş yerel veritabanı + şema
U=postgresql://postgres@localhost:55432/biletfeed_faz4ab
DATABASE_URL=$U npx prisma db push --skip-generate
# 2) Yerel sır ve tohum (oturum çerezleri fixture.json'a yazılır; dosyayı paylaşmayın)
SECRET="local-faz4-ab-only-$(openssl rand -hex 16)"
TICKET_SECRET_KEY="local-faz4-ab-ticket-$(openssl rand -hex 24)"   # aktarım kabulü token yeniler; yoksa kabul 500 ile kapalı kalır
DATABASE_URL=$U NEXTAUTH_SECRET=$SECRET npx tsx scripts/faz4-ab/seed.ts /tmp/faz4-fixture.json
# 3) Yalnız bu değişkenlerle üretim derlemesi
SKIP_MIGRATE=true npx next build
env -i PATH="$PATH" HOME="$HOME" DATABASE_URL=$U DIRECT_URL=$U NEXTAUTH_SECRET=$SECRET TICKET_SECRET_KEY=$TICKET_SECRET_KEY \
  NEXT_PUBLIC_SITE_URL=http://localhost:3401 PAYMENT_PROVIDER=mock AI_ENABLED=false NODE_ENV=production \
  npx next start -p 3401
# 4) Testler (veritabanı psql ile 55432 portunda okunur)
node scripts/faz4-ab/ab.mjs /tmp/faz4-fixture.json
```

Sınır: Firebase istemcisi yapılandırılmadığı için `/profil/*` sayfalarının
istemci tarafı görünümü burada test edilmez; sunucu tarafı oturum kapısı test
edilir.
