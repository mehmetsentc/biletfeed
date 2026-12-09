/** İletişim formu → mailto taslağı (sunucuya veri gönderilmez). */
export type ContactDraft = { name: string; email: string; subject: string; message: string };

const clip = (v: string, max: number) => v.replace(/\r\n?/g, '\n').trim().slice(0, max);

export function buildContactMailto(to: string, draft: ContactDraft): string {
  const subject = clip(draft.subject, 150) || 'Biletfeed iletişim';
  const lines = [
    clip(draft.message, 2000),
    '',
    '—',
    `Ad Soyad: ${clip(draft.name, 120)}`,
    `E-posta: ${clip(draft.email, 200)}`
  ];
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
}
