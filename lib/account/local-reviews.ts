const STORAGE_PREFIX = 'bf-local-reviews:';

/**
 * Eski sürümün yalnız tarayıcıya yazdığı (sunucuya hiç gitmemiş)
 * değerlendirmeleri siler.
 */
export function clearLegacyLocalReviews(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${uid}`);
  } catch {
    // depolama erişilemiyorsa yapılacak bir şey yok
  }
}
