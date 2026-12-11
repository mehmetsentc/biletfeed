/**
 * GÖREV 02 — Ödeme sonrası bilet oluşturma hatalarının sınıflandırılması.
 *
 * Kalıcı iş hatası (retryable=false): aynı tahsilat için tekrar denemek sonucu
 * değiştirmez (stok bitti, koltuk satıldı, sipariş uygun değil). Tahsilat
 * `refund_required` olur.
 *
 * Geçici hata (retryable=true): koltuk başka bir bekleyen siparişte rezerve
 * (rezervasyon süresi dolunca çözülebilir). Tahsilat `captured` kalır, mutabakat
 * cron'u yeniden dener; deneme sınırı aşılınca `refund_required` olur.
 *
 * Sınıflandırılmamış her hata (DB bağlantısı vb.) geçici kabul edilir: para
 * alınmış olabilir, kesin karar verilmeden iade başlatılmaz.
 *
 * Mesajlar önceki `Error` mesajlarıyla aynıdır (kullanıcıya gösterilen metinler değişmez).
 */
export type FulfillmentErrorCode =
  | 'insufficient_stock'
  | 'seat_sold'
  | 'seat_held'
  | 'ticket_type_missing'
  | 'order_not_found'
  | 'order_not_eligible'
  | 'duplicate_capture_for_order'
  /** Callback sağlayıcısı siparişin ödeme sağlayıcısı değil (ör. iyzico siparişine Tosla callback'i) */
  | 'provider_mismatch'
  /** PSP ödeme kimliği başka bir siparişe (ve sepet grubuna) bağlı */
  | 'payment_id_conflict'
  /** Etkinlik (veya seans) ödeme gelmeden iptal edilmiş — bilet üretilmez */
  | 'event_cancelled';

const RETRYABLE: ReadonlySet<FulfillmentErrorCode> = new Set(['seat_held']);

/** İnsan kararı gerektiren durumlar — otomatik iade önerilmez */
const NEEDS_REVIEW: ReadonlySet<FulfillmentErrorCode> = new Set([
  'order_not_found',
  'duplicate_capture_for_order',
  'provider_mismatch',
  'payment_id_conflict'
]);

export class FulfillmentError extends Error {
  readonly code: FulfillmentErrorCode;
  constructor(code: FulfillmentErrorCode, message: string) {
    super(message);
    this.name = 'FulfillmentError';
    this.code = code;
  }
  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }
  get needsReview(): boolean {
    return NEEDS_REVIEW.has(this.code);
  }
}

export function isFulfillmentError(err: unknown): err is FulfillmentError {
  return err instanceof FulfillmentError;
}
