import Link from 'next/link';
import { Heart, UserCheck, Bell } from 'lucide-react';
import { createPageMetadata } from '@/lib/seo/metadata';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'İlgi Alanları',
  path: '/profil/ilgi-alanlari'
});

const ALTERNATIVES = [
  { href: '/favorilerim', label: 'Favori etkinlikleriniz', icon: Heart, text: 'Beğendiğiniz etkinlikleri kaydedin.' },
  { href: '/takip-ettiklerim', label: 'Takip ettikleriniz', icon: UserCheck, text: 'Organizatör ve mekânların yeni etkinliklerinden haberdar olun.' },
  { href: '/profil/ayarlar', label: 'Bildirim tercihleri', icon: Bell, text: 'Hangi kanaldan bildirim alacağınızı seçin.' }
];

/**
 * İlgi alanı seçimi için kalıcı depolama (şema alanı) henüz yok. Kaydediyormuş
 * gibi görünen form yerine dürüst bilgi ve gerçek çalışan alternatifler.
 */
export default function ProfileInterestsPage() {
  return (
    <div className="max-w-2xl space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">İlgi Alanları</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          İlgi alanı seçimi henüz hesabınıza kaydedilemiyor; bu yüzden şimdilik seçim formu göstermiyoruz.
          Önerileri kişiselleştirmek için aşağıdaki çalışan özellikleri kullanabilirsiniz.
        </p>
      </header>
      <ul className="grid gap-3">
        {ALTERNATIVES.map(({ href, label, icon: Icon, text }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex min-h-14 items-start gap-3 rounded-[var(--radius-card)] border border-border bg-card p-4 hover:bg-[var(--bf-muted-surface)] focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                <span className="block font-semibold">{label}</span>
                <span className="block text-sm text-muted-foreground">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
