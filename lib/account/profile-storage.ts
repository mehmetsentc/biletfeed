const STORAGE_PREFIX = 'bf-user-profile:';

/**
 * Eski profil formunun yalnız bu tarayıcıya yazdığı ek alanları (telefon,
 * doğum tarihi, TC kimlik, fatura) siler. Bu veriler sunucuya hiç
 * gönderilmiyor ve hiçbir yerde okunmuyordu; ortak cihazda kalmamaları için
 * temizlenir.
 */
export function clearLegacyProfileExtras(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${uid}`);
  } catch {
    // depolama erişilemiyorsa yapılacak bir şey yok
  }
}
