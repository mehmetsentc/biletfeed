/**
 * Kapı tarama sonucunun görsel sınıflandırması — yalnız gösterim.
 * Doğrulama kararını sunucu verir (lib/services/ticket-validation.ts); burada
 * hiçbir sonuç "geçerli"ye yükseltilmez. Yalnız status === 'VALID' başarıdır.
 */
export type ScanOutcomeKind =
  | 'valid'
  | 'used'
  | 'expired'
  | 'cancelled'
  | 'refunded'
  | 'wrong_event'
  | 'unauthorized'
  | 'invalid';

export type ScanTone = 'success' | 'warning' | 'danger';

export type ScanOutcome = { kind: ScanOutcomeKind; title: string; tone: ScanTone };

const WRONG_EVENT = [
  /seçili etkinliğe ait değil/i,
  /seçili etkinlik için geçerli değil/i,
  /yalnızca tanımlı etkinlik/i
];
const UNAUTHORIZED = [/yetkiniz yok/i, /hesabıyla giriş yaptınız/i];

export function describeScanOutcome(status: string, message = ''): ScanOutcome {
  switch (status) {
    case 'VALID':
      return { kind: 'valid', title: 'Giriş onaylandı', tone: 'success' };
    case 'USED':
      return { kind: 'used', title: 'Daha önce kullanıldı', tone: 'warning' };
    case 'EXPIRED':
      return { kind: 'expired', title: 'Etkinlik süresi dolmuş', tone: 'warning' };
    case 'CANCELLED':
      return {
        kind: 'cancelled',
        title: /etkinlik iptal edildi/i.test(message) ? 'Etkinlik iptal edildi' : 'Bilet iptal edilmiş',
        tone: 'danger'
      };
    case 'REFUNDED':
      return { kind: 'refunded', title: 'Bilet iade edilmiş', tone: 'danger' };
  }
  if (WRONG_EVENT.some((r) => r.test(message))) {
    return { kind: 'wrong_event', title: 'Yanlış etkinlik', tone: 'danger' };
  }
  if (UNAUTHORIZED.some((r) => r.test(message))) {
    return { kind: 'unauthorized', title: 'Bu bilet için yetki yok', tone: 'danger' };
  }
  return { kind: 'invalid', title: 'Geçersiz bilet', tone: 'danger' };
}

/** İstek hiç sonuçlanmadığında (HTTP/bağlantı) gösterilecek durum. */
export type ScanErrorKind = 'session' | 'rejected' | 'rate_limited' | 'offline' | 'network' | 'server';

export function describeScanError(kind: ScanErrorKind): { title: string; tone: ScanTone } {
  switch (kind) {
    case 'offline':
      return { title: 'Çevrimdışı — giriş onaylanmadı', tone: 'warning' };
    case 'network':
      return { title: 'Bağlantı hatası — giriş onaylanmadı', tone: 'warning' };
    case 'rate_limited':
      return { title: 'Çok hızlı tarama', tone: 'warning' };
    case 'session':
      return { title: 'Oturum gerekli', tone: 'danger' };
    case 'rejected':
      return { title: 'İstek reddedildi', tone: 'danger' };
    default:
      return { title: 'Doğrulama yapılamadı', tone: 'danger' };
  }
}
