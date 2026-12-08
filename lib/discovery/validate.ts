import type { ExternalPlatform } from '@prisma/client';
import type { ScrapedEventRaw } from '@/lib/scraper/types';
import { isKnownLocationSlug, resolveLocation } from '@/lib/discovery/provinces';

/**
 * Harici etkinlik doğrulama (GÖREV 06).
 *
 * Kaynak platformdan gelen her kayıt veritabanına yazılmadan önce burada
 * kontrol edilir. Hatalı kayıt (geçersiz tarih, yabancı alan adına giden link,
 * bilinmeyen şehir…) yazılmaz; düzeltilebilir sorunlar normalize edilir ve
 * uyarı olarak raporlanır. Saf fonksiyon — DB ve ağ erişimi yok.
 */

/** Etkinlik linkinin gidebileceği alan adları (alt alan adları dahil) */
export const PLATFORM_DOMAINS: Record<ExternalPlatform, readonly string[]> = {
  BILETIX: ['biletix.com'],
  PASSO: ['passo.com.tr'],
  BUBILET: ['bubilet.com.tr'],
  BILETINO: ['biletino.com'],
  BILETIMO: ['biletimo.com'],
  GECCE: ['gecce.com'],
  // Kaynak sayfası (bilgi amaçlı) — bilet linki ayrıca doğrulanır
  IZMIR_ACIK_VERI: ['kultursanat.izmir.bel.tr'],
  TICKETMASTER: ['ticketmaster.com', 'biletix.com', 'ticketmaster.com.tr', 'universe.com', 'ticketweb.com']
};

export const VALIDATION_LIMITS = {
  titleMin: 3,
  titleMax: 300,
  /** Etkinlik bitişinden sonra bu kadar süre geçtiyse "geçmiş" sayılır */
  pastGraceMs: 6 * 3600_000,
  /** Bu kadar ileri tarihli kayıtlar şüphelidir (yanlış yıl ayrıştırma) */
  maxFutureMs: 730 * 86400_000,
  /** Süresi bundan uzun etkinlik (festival hariç) şüphelidir */
  maxDurationMs: 45 * 86400_000,
  defaultDurationMs: 3 * 3600_000,
  maxPrice: 1_000_000
} as const;

export type ValidationCode =
  | 'title_missing'
  | 'title_too_long'
  | 'url_invalid'
  | 'url_foreign_domain'
  | 'external_id_missing'
  | 'start_invalid'
  | 'event_past'
  | 'start_too_far'
  | 'end_before_start'
  | 'duration_too_long'
  | 'price_invalid'
  | 'free_price_mismatch'
  | 'city_unknown'
  | 'location_unverified'
  | 'price_unknown'
  | 'city_normalized'
  | 'cover_missing';

export interface ValidationIssue {
  code: ValidationCode;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  /** Yazmayı engelleyen sorunlar */
  errors: ValidationIssue[];
  /** Düzeltilerek kabul edilen ya da bilgi amaçlı sorunlar */
  warnings: ValidationIssue[];
  /** Düzeltmeler uygulanmış kayıt (valid=false ise yazılmamalı) */
  event: ScrapedEventRaw;
}

function hostMatches(host: string, domains: readonly string[]): boolean {
  const h = host.toLowerCase();
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
}

export function validateScrapedEvent(raw: ScrapedEventRaw, now: Date = new Date()): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const event: ScrapedEventRaw = { ...raw, tags: [...(raw.tags ?? [])] };

  // Başlık
  const title = (raw.title ?? '').replace(/\s+/g, ' ').trim();
  if (title.length < VALIDATION_LIMITS.titleMin) {
    errors.push({ code: 'title_missing', message: 'Başlık boş veya çok kısa' });
  } else if (title.length > VALIDATION_LIMITS.titleMax) {
    errors.push({ code: 'title_too_long', message: `Başlık ${title.length} karakter` });
  }
  event.title = title;

  if (!raw.externalId?.trim()) {
    errors.push({ code: 'external_id_missing', message: 'Kaynak etkinlik kimliği yok' });
  }

  // Link: https + platformun kendi alan adı (yanlış/yabancı yönlendirmeyi engeller)
  let url: URL | null = null;
  try {
    url = new URL(raw.externalUrl);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== 'https:') {
    errors.push({ code: 'url_invalid', message: 'Etkinlik linki geçerli bir https adresi değil' });
  } else if (!hostMatches(url.hostname, PLATFORM_DOMAINS[raw.platform] ?? [])) {
    errors.push({
      code: 'url_foreign_domain',
      message: `Link ${url.hostname} — ${raw.platform} alan adı değil`
    });
  }

  // Tarihler
  const start = raw.startDate instanceof Date ? raw.startDate : new Date(raw.startDate);
  let end = raw.endDate instanceof Date ? raw.endDate : new Date(raw.endDate);
  if (Number.isNaN(start.getTime())) {
    errors.push({ code: 'start_invalid', message: 'Başlangıç tarihi okunamadı' });
  } else {
    if (Number.isNaN(end.getTime()) || end.getTime() < start.getTime()) {
      warnings.push({ code: 'end_before_start', message: 'Bitiş tarihi geçersiz; başlangıç + 3 saat alındı' });
      end = new Date(start.getTime() + VALIDATION_LIMITS.defaultDurationMs);
    }
    if (end.getTime() - start.getTime() > VALIDATION_LIMITS.maxDurationMs && raw.eventType !== 'festival') {
      warnings.push({ code: 'duration_too_long', message: 'Etkinlik süresi 45 günden uzun' });
    }
    if (end.getTime() < now.getTime() - VALIDATION_LIMITS.pastGraceMs) {
      errors.push({ code: 'event_past', message: 'Etkinlik tarihi geçmiş' });
    }
    if (start.getTime() > now.getTime() + VALIDATION_LIMITS.maxFutureMs) {
      errors.push({ code: 'start_too_far', message: 'Başlangıç 2 yıldan ileri (tarih ayrıştırma hatası olabilir)' });
    }
    event.startDate = start;
    event.endDate = end;
  }

  // Fiyat
  if (!Number.isFinite(raw.price) || raw.price < 0 || raw.price > VALIDATION_LIMITS.maxPrice) {
    errors.push({ code: 'price_invalid', message: `Fiyat geçersiz: ${raw.price}` });
  } else if (raw.isFree && raw.price > 0) {
    warnings.push({ code: 'free_price_mismatch', message: 'Ücretsiz işaretli ama fiyatı var; ücretli kabul edildi' });
    event.isFree = false;
  }

  // Konum kararı (GÖREV 06.2): adaptör kanıt verdiyse ve karar yayınlanabilir
  // değilse (bilinmiyor / belirsiz / çelişkili) kayıt reddedilir → admin inceleme.
  if (raw.locationStatus && !['verified', 'inferred'].includes(raw.locationStatus)) {
    errors.push({
      code: 'location_unverified',
      message: `Konum doğrulanamadı (${raw.locationStatus}): ${raw.locationReason ?? ''}`.trim()
    });
  } else if (!raw.citySlug?.trim()) {
    errors.push({ code: 'city_unknown', message: 'Şehir bilgisi yok (varsayılan şehir atanmaz)' });
  } else if (!isKnownLocationSlug(raw.citySlug)) {
    const resolved = resolveLocation(raw.citySlug) ?? resolveLocation(raw.cityName);
    if (resolved) {
      warnings.push({
        code: 'city_normalized',
        message: `Şehir "${raw.citySlug}" → ${resolved.slug}`
      });
      event.citySlug = resolved.slug;
      event.cityName = resolved.name;
    } else {
      errors.push({ code: 'city_unknown', message: `Bilinmeyen şehir: ${raw.cityName || raw.citySlug}` });
    }
  }

  if (raw.priceKnown === false && !raw.isFree) {
    warnings.push({ code: 'price_unknown', message: 'Fiyat kaynakta okunamadı; "fiyat bilinmiyor" olarak gösterilir' });
  }

  // Görsel
  if (!raw.coverImage || !/^https:\/\//.test(raw.coverImage)) {
    warnings.push({ code: 'cover_missing', message: 'Kapak görseli yok' });
  }

  return { valid: errors.length === 0, errors, warnings, event };
}

export interface ValidationSummary {
  checked: number;
  valid: number;
  rejected: number;
  byCode: Partial<Record<ValidationCode, number>>;
}

export function summarizeValidation(results: ValidationResult[]): ValidationSummary {
  const byCode: Partial<Record<ValidationCode, number>> = {};
  for (const r of results) {
    for (const i of [...r.errors, ...r.warnings]) byCode[i.code] = (byCode[i.code] ?? 0) + 1;
  }
  const valid = results.filter((r) => r.valid).length;
  return { checked: results.length, valid, rejected: results.length - valid, byCode };
}
