/**
 * Kapı girişi için saf (DB'siz test edilebilir) karar yardımcıları.
 * Asıl doğrulama ve atomik yazım: lib/services/ticket-validation.ts.
 */
import type { EntryPolicy } from '@prisma/client';

export function entryBlocked(policy: EntryPolicy, entryCount: number, status: string): boolean {
  if (policy === 'single') {
    return status === 'USED' || entryCount > 0;
  }
  return false;
}

/**
 * Koşullu giriş yazımı (status VALID) başarısız olduğunda biletin TAZE durumuna
 * göre kapı sonucu. Okutma ile iade/iptal/kullanım yarışında tek tutarlı sonuç:
 * iade kazandıysa REFUNDED, iptal kazandıysa CANCELLED, başka okutma kazandıysa
 * USED; aksi hâlde (token değişti, bilet silindi) INVALID.
 */
export function resolveLostEntryClaim(
  fresh: { status: string; entryCount: number; deletedAt: Date | null } | null,
  policy: EntryPolicy
): 'REFUNDED' | 'CANCELLED' | 'USED' | 'INVALID' {
  if (!fresh || fresh.deletedAt) return 'INVALID';
  if (fresh.status === 'REFUNDED') return 'REFUNDED';
  if (fresh.status === 'CANCELLED') return 'CANCELLED';
  if (fresh.status === 'USED' || entryBlocked(policy, fresh.entryCount, fresh.status)) {
    return 'USED';
  }
  return 'INVALID';
}

/** İptal edilmiş etkinlik / seans kapısında gösterilen ret mesajı. */
export const EVENT_CANCELLED_MESSAGE = 'Etkinlik iptal edildi — bu bilet ile giriş yapılamaz';

/**
 * Kapı etkinliği (tekli bilette etkinliğin kendisi, kombine/seri bilette
 * okutulan seans) iptal edildiyse giriş verilmez — mevcut bilet sahipleri dahil.
 * Ertelenen etkinlik iptal DEĞİLDİR: durum `published` kalır, yalnız tarih
 * değişir (bkz. recordEventScheduleChange); biletler geçerlidir.
 */
export function isEventEntryClosed(eventStatus: string | null | undefined): boolean {
  return eventStatus === 'cancelled';
}
