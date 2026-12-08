/**
 * AI taslağı için olgu ve telif güvenlik kontrolü (saf fonksiyon, AI/DB yok).
 *
 * AI'ın kaynakta olmayan bilgi üretmesini tam olarak tespit etmek mümkün
 * değildir; bu kontrol en riskli ve ölçülebilir işaretleri yakalar ve
 * editöre gösterir. Uyarısı olan taslak otomatik yayına ASLA gidemez.
 *
 *  - unsupported_number: taslakta olup kaynakta geçmeyen rakam (tarih, yıl, fiyat, saat)
 *  - unsupported_quote:  kaynakta olmayan tırnaklı söz (uydurma alıntı riski)
 *  - verbatim_copy:      kaynaktan 12+ kelimelik birebir dizi (telif riski)
 *  - rumor_language:     söylenti dili ("iddia", "kulis", "rumor") — doğrulanmamış olgu riski
 *  - unsupported_date:   kaynakta geçmeyen ay adı (Ocak…Aralık / January…December)
 *  - unsupported_price:  kaynakta fiyat/para birimi yokken taslakta fiyat ifadesi (TL, ₺, €, $)
 *  - unsupported_city:   kaynakta geçmeyen Türkiye il adı
 *  - unsupported_status: kaynakta olmayan satış/kapasite durumu ("tükendi", "satışta", "kapalı gişe")
 *
 * KAPSAM VE SINIRLAR (GÖREV 07.1):
 *  - Sezgiseldir; anlamsal yanlışlığı (ör. doğru rakam yanlış bağlamda), sanatçı/etkinlik
 *    eşleşmesini, mekân adını ve bağlantı doğruluğunu KANITLAMAZ. Bu alanlar editör
 *    onayında kontrol edilir; sanatçı/etkinlik bağlantısı ayrıca eşleştiriciyle önerilir.
 *  - 12 kelimelik birebir dizi kontrolü bir TELİF GARANTİSİ DEĞİLDİR: yakın parafraz,
 *    çeviri veya yapı kopyası yakalanmaz. Yalnızca en bariz kopyalamayı işaretler.
 *  - Kaynak metni yalnızca kuyruktaki başlık + özet ise kontrol de onunla sınırlıdır.
 *  - Uyarısız sonuç "doğrulandı" anlamına gelmez; yalnızca bu işaretlerin bulunmadığını gösterir.
 */
import { foldTurkish } from '@/lib/feed/dedupe';

export type FactCheckIssue = {
  code:
    | 'unsupported_number'
    | 'unsupported_quote'
    | 'verbatim_copy'
    | 'rumor_language'
    | 'unsupported_date'
    | 'unsupported_price'
    | 'unsupported_city'
    | 'unsupported_status';
  detail: string;
};

export type FactCheckResult = { ok: boolean; issues: FactCheckIssue[] };

const VERBATIM_WINDOW = 12;

function words(text: string): string[] {
  return foldTurkish(text)
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d+(?:[.,:]\d+)*/g)) {
    const n = m[0].replace(/[.,:]/g, '');
    // 1 haneli sayılar (sıra, "3 konser") düşük risk — yine de kontrol edilir
    out.add(n.replace(/^0+(?=\d)/, ''));
  }
  return out;
}

function quotesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/["“”«»]([^"“”«»]{12,300})["“”«»]/g)) out.push(m[1].trim());
  return out;
}

const RUMOR_TERMS = ['iddia', 'kulis', 'soylenti', 'dedikodu', 'rumor', 'reportedly', 'kulaktan', 'sizan bilgi'];

const MONTHS = [
  'ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december'
];

const PRICE_RE = /(\d[\d.,]*\s*(tl|try|lira|₺|€|eur|euro|usd|\$|dolar))|((₺|€|\$)\s*\d)/i;

const STATUS_TERMS = ['tukendi', 'kapali gise', 'satista', 'satisa cikti', 'sold out', 'son biletler', 'kontenjan doldu'];

const TR_CITIES = [
  'adana', 'adiyaman', 'afyonkarahisar', 'agri', 'aksaray', 'amasya', 'ankara', 'antalya', 'ardahan', 'artvin', 'aydin',
  'balikesir', 'bartin', 'batman', 'bayburt', 'bilecik', 'bingol', 'bitlis', 'bolu', 'burdur', 'bursa', 'canakkale',
  'cankiri', 'corum', 'denizli', 'diyarbakir', 'duzce', 'edirne', 'elazig', 'erzincan', 'erzurum', 'eskisehir',
  'gaziantep', 'giresun', 'gumushane', 'hakkari', 'hatay', 'igdir', 'isparta', 'istanbul', 'izmir', 'kahramanmaras',
  'karabuk', 'karaman', 'kars', 'kastamonu', 'kayseri', 'kilis', 'kirikkale', 'kirklareli', 'kirsehir', 'kocaeli',
  'konya', 'kutahya', 'malatya', 'manisa', 'mardin', 'mersin', 'mugla', 'mus', 'nevsehir', 'nigde', 'ordu', 'osmaniye',
  'rize', 'sakarya', 'samsun', 'sanliurfa', 'siirt', 'sinop', 'sirnak', 'sivas', 'tekirdag', 'tokat', 'trabzon',
  'tunceli', 'usak', 'van', 'yalova', 'yozgat', 'zonguldak', 'bodrum', 'cesme', 'kapadokya'
];

function hasWord(folded: string, term: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${term.replace(/ /g, '\\s+')}`, 'i').test(folded);
}

export function checkDraftAgainstSource(
  draft: { title: string; summary?: string | null; content: string },
  sourceText: string
): FactCheckResult {
  const issues: FactCheckIssue[] = [];
  const draftText = `${draft.title}\n${draft.summary ?? ''}\n${draft.content}`;

  const sourceNumbers = numbersIn(sourceText);
  const missing = [...numbersIn(draftText)].filter((n) => !sourceNumbers.has(n));
  if (missing.length > 0) {
    issues.push({ code: 'unsupported_number', detail: `Kaynakta geçmeyen rakamlar: ${missing.slice(0, 8).join(', ')}` });
  }

  const foldedSource = foldTurkish(sourceText);
  for (const q of quotesIn(draftText)) {
    if (!foldedSource.includes(foldTurkish(q).slice(0, 40))) {
      issues.push({ code: 'unsupported_quote', detail: `Kaynakta olmayan alıntı: “${q.slice(0, 80)}”` });
    }
  }

  const sw = words(sourceText);
  if (sw.length >= VERBATIM_WINDOW) {
    const grams = new Set<string>();
    for (let i = 0; i + VERBATIM_WINDOW <= sw.length; i += 1) grams.add(sw.slice(i, i + VERBATIM_WINDOW).join(' '));
    const dw = words(draft.content);
    for (let i = 0; i + VERBATIM_WINDOW <= dw.length; i += 1) {
      const g = dw.slice(i, i + VERBATIM_WINDOW).join(' ');
      if (grams.has(g)) {
        issues.push({ code: 'verbatim_copy', detail: `Kaynaktan birebir dizi: “${g.slice(0, 90)}…”` });
        break;
      }
    }
  }

  const foldedDraft = ` ${foldTurkish(draftText)} `;
  const rumor = RUMOR_TERMS.filter((t) => foldedDraft.includes(t));
  if (rumor.length > 0) {
    issues.push({ code: 'rumor_language', detail: `Doğrulanmamış bilgi dili: ${rumor.join(', ')}` });
  }

  const foldedSrc = ` ${foldTurkish(sourceText)} `;
  const missingMonths = MONTHS.filter((m) => hasWord(foldedDraft, m) && !hasWord(foldedSrc, m));
  if (missingMonths.length > 0) {
    issues.push({ code: 'unsupported_date', detail: `Kaynakta geçmeyen tarih/ay: ${missingMonths.join(', ')}` });
  }

  if (PRICE_RE.test(draftText) && !PRICE_RE.test(sourceText)) {
    issues.push({ code: 'unsupported_price', detail: 'Taslakta kaynakta bulunmayan fiyat ifadesi var' });
  }

  const missingCities = TR_CITIES.filter((c) => hasWord(foldedDraft, c) && !hasWord(foldedSrc, c));
  if (missingCities.length > 0) {
    issues.push({ code: 'unsupported_city', detail: `Kaynakta geçmeyen şehir: ${missingCities.slice(0, 5).join(', ')}` });
  }

  const missingStatus = STATUS_TERMS.filter((t) => hasWord(foldedDraft, t) && !hasWord(foldedSrc, t));
  if (missingStatus.length > 0) {
    issues.push({ code: 'unsupported_status', detail: `Kaynakta olmayan satış/kapasite durumu: ${missingStatus.join(', ')}` });
  }

  return { ok: issues.length === 0, issues };
}
