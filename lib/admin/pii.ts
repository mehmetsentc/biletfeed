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

/**
 * Görünen ad, e-postanın yerel kısmından türetilmişse (kayıtta ad girilmediğinde
 * varsayılan budur) adresi ele verir; bu durumda maskelenir. Gerçek ad aynen kalır.
 */
export function maskDisplayName(
  displayName: string | null | undefined,
  email: string | null | undefined
): string {
  const name = (displayName ?? '').trim();
  if (!name) return '—';
  if (name.includes('@')) return '•••';
  const local = (email ?? '').split('@')[0]?.trim().toLowerCase() ?? '';
  const lower = name.toLocaleLowerCase('tr-TR');
  if (local && (lower === local || local.startsWith(lower) || lower.startsWith(local))) {
    return `${name[0]}•••`;
  }
  return name;
}

/** IBAN: yalnız ülke kodu ve son 4 hane görünür. */
export function maskIban(iban: string | null | undefined): string {
  const v = (iban ?? '').replace(/\s+/g, '');
  if (v.length < 8) return '•••';
  return `${v.slice(0, 2)}•• •••• ${v.slice(-4)}`;
}

/**
 * IBAN görünürlük kuralı (CSV, API, dashboard ve detayda aynı): tam IBAN
 * yalnız `finance.iban.view` (süper admin dahil) ile; aksi hâlde maskeli.
 */
export function ibanForViewer(iban: string | null | undefined, canSeeFull: boolean): string | null {
  if (iban == null || iban === '') return iban ?? null;
  return canSeeFull ? iban : maskIban(iban);
}

/** Telefon: yalnız son 2 hane görünür. */
export function maskPhone(phone: string | null | undefined): string {
  const d = (phone ?? '').replace(/\D/g, '');
  if (d.length < 4) return '—';
  return `••• ${d.slice(-2)}`;
}
