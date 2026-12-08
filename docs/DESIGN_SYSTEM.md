# BiletFeed Design System v3

> Güncelleme: 2026-12-08 (GÖREV 05). Eski turuncu (#FF8A00) ve hatalı neon (#DFFF00) dönemi kapandı.

## Resmi marka renkleri

| Renk | Hex | Kullanım |
|------|-----|----------|
| Primary Neon Lime | `#D9F61A` | Dolgu/vurgu: primary buton, aktif çip, ince bar, ikon zemini, odak halesi |
| Brand Black | `#000000` | Metin (açık tema), koyu tema zemini, neon üzerindeki metin/ikon |
| Brand White | `#FFFFFF` | Açık tema zemini, koyu temada metin |

Kaynak: `BiletFeed_Logo/` orijinal logo dosyaları. Karar: `docs/DECISIONS.md` (2026-12-07).

### Kontrast kuralları (WCAG AA)

| Kombinasyon | Oran | Durum |
|-------------|------|-------|
| Siyah metin / neon dolgu | 17,2:1 | ✅ Tüm neon butonlarda zorunlu |
| Neon metin / siyah zemin | 17,2:1 | ✅ Koyu temada vurgu metni |
| Neon metin / beyaz zemin | 1,2:1 | ❌ **Yasak** — açık zeminde neon metin kullanılmaz |
| `#737373` muted / beyaz | 4,7:1 | ✅ |
| `#8A8A8A` muted / siyah | 6,0:1 | ✅ |
| E-posta olive `#6D7B0D` / beyaz | 4,7:1 | ✅ (e-postada vurgu metni) |

Bu kurallar `lib/config/design-tokens.test.ts` ile CI'da doğrulanır (light, dark, force-light).

## Mimari

| Katman | Dosya | Rol |
|--------|-------|-----|
| CSS token kaynağı | `app/theme.css` | `:root` (light), `.dark`, `.force-light-theme` |
| Tailwind eşlemesi | `app/globals.css` `@theme inline` | `bg-primary`, `text-accent-ink`, `bg-hover` … |
| TS referansı | `lib/config/design-tokens.ts` | `brandColors`, `neonAlpha()`, `designTokens` — CSS değişkeni kullanılamayan yerler (e-posta, SVG/PDF, manifest, OG, banner) |
| Uyumluluk katmanı | `lib/config/brand-theme.ts` | Eski `brandTheme.orange*` adları (değer = neon) |
| Tema | `next-themes` (`bf_theme`; Light / Dark / System, varsayılan Dark) | mimari değişmedi |

`theme.css` ↔ `design-tokens.ts` değerleri aynıdır; test farkı yakalar.

## Semantik tokenlar

| Token (Tailwind) | Light | Dark |
|------------------|-------|------|
| `background` / `foreground` | #FFF / #000 | #000 / #FFF |
| `surface`, `card` | #FAFAFA, #FFF | #0B0B0B, #111 |
| `border` | #ECECEC | #232323 |
| `muted-foreground` | #555 | #BDBDBD |
| `primary` / `primary-foreground` | #D9F61A / #000 | #D9F61A / #000 |
| `primary-hover` / `primary-active` | #E1F848 / #BFD817 | aynı |
| `accent-ink` (vurgu **metni**) | #000 | #D9F61A |
| `hover`, `active` (yüzey) | siyah %4 / %8 | beyaz %6 / %10 |
| `disabled` / `disabled-foreground` | #F2F2F2 / #B4B4B4 | #1A1A1A / #5A5A5A |
| `focus-ring` (`ring`) | #000 iç halka + neon dış hale | neon |
| `success` | #15803D | #22C55E |
| `warning` (dolgu) / `warning-foreground` | #D97706 / #000 | aynı |
| `warning-text` (CSS var) | #B45309 | #FBBF24 |
| `error` / `destructive` | #DC2626 | #DC2626 |
| `information` / `info` | #2563EB | #2563EB |

Semantik turuncu/amber (uyarı, durum) **marka rengi değildir** ve korunur.

## Kullanım

```tsx
// ✅ Neon dolgu + siyah metin
className="bg-primary text-primary-foreground hover:bg-primary-hover"

// ✅ Vurgu metni / link (açıkta siyah, koyuda neon)
className="text-accent-ink underline underline-offset-2"

// ❌ Açık zeminde neon metin
className="text-primary"            // yalnızca her zaman koyu yüzeylerde
className="hover:text-[var(--bf-neon-pressed)]"

// ✅ CSS kullanılamayan yerde
import { brandColors, neonAlpha } from '@/lib/config/design-tokens';

// ❌ Hardcoded
'#DFFF00', '#FF8A00', 'rgba(223,255,0,…)', '#050505'
```

## Logo, favicon, ikonlar

| Varlık | Dosya | Not |
|--------|-------|-----|
| Logo (koyu zemin) | `public/brand/logo-light(-sm).png` | `brandLogos.forDarkSurface` |
| Logo (açık zemin / Light Mode) | `public/brand/logo-mono-black(-sm).png` | `brandLogos.forLightSurface` — resmî karar 2026-12-08 (06.4): tamamen siyah, geometri `logo-dark` ile birebir. Bilet PDF'leri, JSON-LD logosu ve e-posta gömme de bunu kullanır. |
| Arşiv (açık zemin, lime "feed") | `public/brand/logo-dark(-sm).png` | kullanılmıyor; korunur |
| Uygulama / mağaza ikonu | `biletfeed_App_icon.png`, `playstore-assets/biletfeed_icon_512.png` | #000 zemin + #D9F61A bilet/B; orijinaller `*-orange-original.png`; mağazaya otomatik yükleme yok |
| Favicon / PWA | `public/brand/favicon.png` (512), `favicon-192.png` | Hareketli "B" bilet sembolü, #D9F61A + siyah zemin |
| Next ikonları | `app/icon.png` (32), `app/apple-icon.png` (180), `app/favicon.ico` (16/32/48) | aynı sembol |
| Kaynak | `scripts/brand/favicon-source.png` | şeffaf, orijinal geometri |
| Üretim | `python3 scripts/brand/generate-favicons.py` | geometri değişmez; sonra `brandAssetsVersion` artırılır |
| Manifest | `app/manifest.ts` | `theme_color` #D9F61A, `background_color` #000 |

Önbellek kırma: `brandAssetsVersion` (`lib/config/brand-theme.ts`, şu an `24`).

Kök dizindeki `make_favicon.command` farklı bir sembolü (`favicon_neon.png`) kullanır — **çalıştırmayın**; yerine yukarıdaki üretim betiği geçerlidir.

## Spacing ve radius

Spacing: `4 · 8 · 12 · 16 · 20 · 24 · 32 · 48 · 64` px (`--space-*`).

| Bileşen | Token | Değer |
|---------|-------|-------|
| Button / Input | `--radius-button` / `--radius-input` | 14px |
| Card | `--radius-card` | 20px |
| Dialog | `--radius-dialog` | 24px |
| Image | `--radius-image` | 18px |

## Bileşen kuralları

- **Primary button:** neon dolgu, siyah metin, hover `primary-hover`, basılı `primary-active`, h-11.
- **Input:** border, odakta `--shadow-focus` (siyah 2px + neon hale; koyu temada neon).
- **Admin / organizatör kabuğu:** siyah (#000), aktif menü neon dolgu + siyah metin.
- **E-posta:** beyaz kart, siyah metin; neon yalnızca CTA zemini ve ince bar; vurgu metni olive `accentDark`.
- **Bilet / PDF / OG:** `brandColors` + `neonAlpha()`.

## Utility sınıfları

```css
.bg-ticket-page, .bg-ticket-card
.bg-organizer-shell, .bg-organizer-header, .bg-organizer-sidebar
.text-brand-orange  /* adı tarihsel; değer = marka neon — yalnız koyu yüzeyde */
.text-organizer-chrome, .text-organizer-chrome-muted
.organizer-surface  /* organizatör içerik alanı — light token override */
```

## Doğrulama

- `npx vitest run lib/config/design-tokens.test.ts` — token senkronu + kontrast.
- Görsel tarama (GÖREV 05): 25 sayfa × 8 genişlik (320–1920) × light/dark; yatay taşma ve açık zeminde neon metin taraması 0 bulgu.

## Kalan işler

- [ ] Açık temada orijinal logo görselindeki "feed" kelimesi neon (beyaz zeminde düşük kontrast) — logo dosyası değiştirilmedi; marka sahibi kararı gerekir.
- [ ] `text-primary` kullanan diğer bileşenler (yalnız koyu yüzeyde olmalı) — yeni kodda `text-accent-ink` tercih edin.
- [ ] Storybook / component gallery.
