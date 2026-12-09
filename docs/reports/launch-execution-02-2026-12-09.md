# LAUNCH EXECUTION 02 — 2026-12-09

Hedef: 15.12.2026 kontrollü ticari lansman. Bu rapor yalnızca bu turda **gerçekten çalıştırılan**
işleri kanıtıyla verir. Mock / yerel sonuçlar sağlayıcı doğrulaması olarak sunulmamıştır.

## 1. 20 kriterin durumu

| # | Kriter | L01 | L02 | Kanıt |
|---|---|---|---|---|
| 1 | Production kararlı, migration geçmişi temiz | PASS | **PASS** | `38a6931` / `dpl_83Rq9DfWkXsa6FfoC1VQTVnSrWhz` READY; 1 saatte runtime hatası 0 |
| 2 | Auth çıkış/no-store/cache izolasyonu | PASS (aday) | **PASS (prod)** | `de51a11` production; `/api/auth/me` 401 `private, no-store`; emulator 32 PASS / 5 NA |
| 3 | Gerçek sağlayıcı auth S1–S8, iOS | BLOCKED | BLOCKED | Bağlı bilgisayar/tarayıcı yok, Firebase oturumu yok |
| 4 | Ödeme bütünlüğü (G02) production | BLOCKED | **READY – onay bekliyor** | Bölüm 6 |
| 5 | Sağlayıcı mutabakatı (G03) | BLOCKED | **READY – G02'den sonra, dry-run** | Bölüm 6 |
| 6 | iyzico Sandbox 16 senaryo | BLOCKED | BLOCKED | Sandbox anahtarlı izole ortam yok (bölüm 5) |
| 7 | Neon schema-only staging | BLOCKED | BLOCKED | Neon bağlayıcısı OAuth bekliyor |
| 8 | Finansal migration'lar PG18'de | BLOCKED | **PASS (yerel)** | PG 18.7: G02+G03 migrate deploy, drift 0, entegrasyon 108/108 |
| 9 | Restore testi | NOT TESTED | NOT TESTED | Neon erişimi gerekli |
| 10 | Sipariş → bilet → muhasebe | PASS | PASS | PG16+PG18 |
| 11 | QR eşzamanlı tek giriş | PASS (yerel) | **PASS (tarayıcı E2E)** | İki Chromium terminal: biri VALID, diğeri USED; `entry_count = 1` |
| 12 | QR yetkisiz/yanlış etkinlik/iptal/iade | PASS (yerel) | **PASS (tarayıcı E2E)** | Bölüm 8 |
| 13 | QR ağ kesintisi | NOT TESTED | **PASS (tarayıcı E2E, sahte ağ)** | Kesintide 0 giriş kaydı; geri gelişte tek giriş. Gerçek cihaz değil |
| 14 | e-Fatura/e-Arşiv test ortamı | NOT TESTED | NOT TESTED | Sağlayıcı test hesabı yok |
| 15 | E-posta akışları | NOT TESTED | NOT TESTED | Preview e-posta göndermez (bilinçli) |
| 16 | Yasal sayfalar | PASS (kısmi) | PASS (kısmi) | MERSİS numarası eksik — uydurulmadı |
| 17 | Müşteri iletişim kanalı | FIX (aday) | **PASS (prod)** | `/iletisim` URL'ye veri yazmıyor, “gönderildi” izlenimi yok; Destek kaydına yönlendirme |
| 18 | İptal sonrası iade/bildirim | NOT_IMPLEMENTED | **PASS (minimal, onay bekliyor)** | `fix/launch-02-operations`; otomatik toplu iade yok |
| 19 | Uçtan uca staging kabulü | BLOCKED | BLOCKED | 3, 6, 7'ye bağlı |
| 20 | Rollback planı | PASS | **PASS** | Hedef `dpl_7vqJb1srjFPYtxjP6MtyEUEAEWCZ` (`de51a11`, EventJoy düzeltmesi içerir) |

## 2. Bu turda tamamlanan kriterler
2 (prod), 8, 11–13 (tarayıcı E2E), 17 (prod), 18 (kod hazır), 20 (güncel hedef).
Ek olarak: G02'de gerçek bir eşzamanlılık hatası bulundu ve düzeltildi (bölüm 6).

## 3. Production'a alınan hotfix'ler

| Release | Commit | Deployment | Kontroller | Rollback hedefi |
|---|---|---|---|---|
| `fix/launch-01-security` | `de51a11` | `dpl_7vqJb1srjFPYtxjP6MtyEUEAEWCZ` | tsc, 499 unit, 48 entegrasyon PG16+PG18, build, emulator 32/5NA; alt alanlar 200, `/iletisim` yeni metin, runtime hatası 0 | `dpl_C2xrJWfaXceFsNru342fewTp36VH` |
| `feat/launch-01-editorial-ops` | `38a6931` | `dpl_83Rq9DfWkXsa6FfoC1VQTVnSrWhz` | tsc, 511 unit, 52 entegrasyon, build, Preview READY; prod: 8 alan 200, `/api/auth/me` 401, runtime hatası 0 | `dpl_7vqJb1srjFPYtxjP6MtyEUEAEWCZ` |

Migration yok, finansal değişiklik yok. A/B/C toplu işlemi uygulanmadı, Storage token iptali yok,
otomatik yayın kapalı. `9866989` ve öncesine dönüş EventJoy açığını yeniden açar — kullanılmamalı.

Analitik: yeni kayıtlarda referrer sorgu dizesi ve 404 path sorgusu kırpılıyor. Eski
`PageView.referrer` / `NotFoundLog` kayıtları **silinmedi, dışa aktarılmadı** (onay gerekir).

## 4. Neon staging ve PG18
- Neon: BLOCKED (bağlayıcı OAuth). Production'a hiçbir işlem yapılmadı; history retention değişmedi.
- PG 18.7 yerel, sentetik (onaylı): G02 migtest drift 0, entegrasyon 80/80; G03 migtest drift 0,
  108/108. Migration kilit testi: Prisma advisory lock (72707369) tutulurken `migrate deploy`
  ~11 sn'de P1002 ile durdu, **hiçbir şey uygulamadı**; kilit bırakılınca başarılı.

## 5. iyzico Sandbox
BLOCKED. 16 senaryonun hiçbiri gerçek sandbox'ta koşulmadı. Yerel mock/fault-injection testleri
(G02/G03 entegrasyon) sağlayıcı sonucu **değildir**. Gerekli: sandbox anahtarlarının yalnızca
izole Preview/staging ortamına eklenmesi (sohbet üzerinden değil).

## 6. G02/G03 migration onay paketi

| | G02 `claude/gorev-02-finansal-butunluk` | G03 `claude/dazzling-gates-ob9pb1` |
|---|---|---|
| HEAD | `1b17bde` (main `de51a11` ile birleşik) | `e64e099` (G02 `1b17bde` dahil) |
| Migration | `20261208000000_payment_captures_and_refunds` | `+ 20261209000000_provider_reconciliation` |
| SHA-256 | `af9f58518d6e14a8…` | `e166ea0cdd3724da…` |
| İçerik | 17 CREATE/ALTER, DROP 0 (additive) | 25 CREATE/ALTER, DROP 0 (additive) |
| PG16 / PG18 | deploy OK, drift 0 / aynı | deploy OK, drift 0 / aynı |
| Testler | unit 497, entegrasyon 80 (PG16+PG18), build OK | unit 508, entegrasyon 108 (PG16+PG18), build OK |
| Varsayılan mod | Otomatik iade / kart iadesi kapalı | Mutabakat **dry-run**, otomatik onarım kapalı |

**Bu turda bulunan hata (G02, `1b17bde`):** eşzamanlı iki ödeme callback'inde `recordCapture`
upsert'i P2002 benzersizlik yarışına düşüp kaybeden callback'e 500 dönüyordu (PG18'de 24/25,
PG16'da 1/10). Para ve bilet bütünlüğü her durumda korunuyordu. Düzeltme: P2002'de mevcut satır
okunur (yazma tekrar denenmez). Sonrası 0/25 her iki sürümde.

Sıra: G02 → production doğrulama → G03 (dry-run). **Eksik kanıt:** Neon staging provası,
iyzico Sandbox, restore doğrulaması. Açık onayınız olmadan migration çalıştırılmayacak.

## 7. Muhasebe ve faturalama
- `fix/launch-02-accounting-estimate` (`f3b4854`, Preview `dpl_Gy7KZbhTKtCW3xgJKpjJ7VDKuFxV` READY):
  PSP komisyonu ekranlarda “Tahmini net tahsilat”; kayıt metadata'sı
  `feeSource: estimated, providerVerified: false`. Oran **değişmedi** (iyzico 0,0289).
  106 TL senaryosu korunuyor (komisyon ≈ 3,06). tsc, 491 unit, 42 entegrasyon.
- Gerçek komisyon: G03 iyzico raporlama mutabakatıyla doğrulanacak (dry-run).
- Ticari model ve mali müşavir karar listesi: L01 raporu §7 (aracı hizmet sağlayıcı mı, doğrudan
  satıcı mı; komisyon faturası; gelir erteleme; iade belgesi). Değişiklik yapılmadı.
- e-Fatura test ortamı: NOT TESTED. MERSİS: TTK 1524 kapsamında şirket sitesinde zorunlu
  olması muhtemel; numara sizden gelmeli, uydurulmadı.

## 8. Organizatör ve QR testleri
`fix/launch-02-operations` (kod `90e5bbe` Preview `dpl_2qfKnboqaBYy6ASeeaTCD3wfM5zL` READY; dokümanlar `06dbecc`):
- **Satış kapısı:** ücretli etkinlik yalnızca `approved` + **işletme doğrulandı** + tam fatura
  profili (IBAN, unvan, vergi dairesi, VKN/TCKN, adres) ile onaylanır; admin panelinde doğrulama düğmesi.
- **İptal/erteleme:** satış anında durur, kayıtlar korunur, denetim kaydı etkilenen sipariş/bilet
  sayısıyla, eski→yeni tarih saklanır ve müşteriye gösterilir; iade talebi manuel kuyruk.
- Entegrasyon (6 test): doğrulanmamış/eksik fatura reddi, ücretsiz onay, ücretsiz→ücretli reddi,
  **organizatörler arası düzenleme/iptal reddi**, iptalde checkout durur, ertelemede bilet geçerli.
  tsc, 503 unit, 54 entegrasyon.
- **QR tarayıcı E2E** (Chromium sahte kamera, gerçek arayüz + html5-qrcode + API, yerel sentetik DB):

| Senaryo | Sonuç |
|---|---|
| Kapı B kodu, A bileti (yetkisiz) | INVALID “yalnızca tanımlı etkinlik”; bilet VALID kaldı |
| Geçerli | VALID “Giriş onaylandı”, entry 1 |
| Kullanılmış | USED |
| Yanlış etkinlik | INVALID |
| İptal | INVALID “Bilet bulunamadı” |
| İade | REFUNDED |
| İki terminal eşzamanlı | VALID + USED, entry 1 |
| Ağ kesintisi → geri gelme | Kesintide istek başarısız, giriş yok; geri gelişte otomatik tekrar okuma → VALID, sonra USED |

  Bulgular: (a) Tarayıcı sayfası kamera bileşeni yüklenmeden çevrimdışı kalırsa hata ekranı açılır —
  operasyon rehberinde “kapıdan 15 dk önce aç ve test bileti okut” kuralı. (b) 1280 px masaüstü
  görünümde tarama kutusu QR'ı tam kapsamıyor; telefon dikey kullanılmalı. (c) Yerel ortamda
  `TICKET_SECRET_KEY` olmadan doğrulama 500 döner; production'da bu değişkenin varlığı MCP
  listesi 100 kayıtla kesildiği için **buradan doğrulanamadı** — Vercel panelinden kontrol edin.
- Organizatör tarayıcı E2E (panel akışları, gerçek auth): BLOCKED — gerçek tarayıcı/sağlayıcı yok.
- Operasyon rehberi: `docs/OPERATIONS-LAUNCH.md` (internet + yedek hat zorunlu).

## 9. Zorunlu onaylar
1. `fix/launch-02-operations` → main (migration yok). Merge sonrası **mevcut doğrulanmamış
   organizatörler** ücretli etkinlik onayı için önce doğrulanmalı.
2. `fix/launch-02-accounting-estimate` → main (migration yok, oran değişmez).
3. G02 production migration (bölüm 6) — tercihen Neon staging + Sandbox sonrası.
4. G03 merge (dry-run) — G02'den sonra.
5. Eski analitik kayıtlarının silinmesi/dışa aktarımı — şu an hiçbir işlem yok.
6. A/B/C toplu işlemleri ve Storage token iptali — hash + ayrı onay (bu turda admin tarayıcı erişimi yok).

## 10. Kalan gerçek engeller
| Engel | Gereken |
|---|---|
| Neon staging / restore | claude.ai → Bağlayıcılar → Neon yetkilendirme |
| iyzico Sandbox | Sandbox anahtarlarını izole Preview ortamına sizin eklemeniz |
| Gerçek auth / iOS / cihazda QR | Masaüstü uygulaması veya Chrome eklentisi ile bilgisayar bağlantısı, ya da fiziksel cihaz testi |
| e-Fatura test | Paraşüt/GİB test hesabı |
| MERSİS | Şirket MERSİS numarası |
| `TICKET_SECRET_KEY` prod | Vercel panelinde varlık kontrolü |
| Mali müşavir kararları | L01 §7 listesi |

Canlı satış tüm zorunlu kriterler sağlanmadan açılmamalıdır. Şu an 3, 4–7, 9, 14, 15, 19 açık.
