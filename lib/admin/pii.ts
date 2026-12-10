/**
 * Admin listelerinde en az kişisel veri: e-posta yalnız ilk harf + alan adı.
 * Tam adres yalnız süper admine gösterilir (bkz. kullanıcılar sayfası).
 */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return '—';
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local[0]}•••@${domain}`;
}
