/**
 * Referrer'ı analitik kaydına yazmadan önce sorgu dizesi ve parçadan arındırır.
 * Sorgu dizesi kişisel veri taşıyabilir (ör. eski iletişim formu ad/e-posta/mesajı
 * GET ile adres çubuğuna yazıyordu); yalnızca köken + yol saklanır.
 */
export function sanitizeReferrer(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.origin}${url.pathname}`.slice(0, 1000);
  } catch {
    return null;
  }
}
