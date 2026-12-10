import { redirect } from 'next/navigation';
import { ProfileLayoutClient } from './profile-layout-client';
import { verifySessionCookie } from '@/lib/auth/session';
import { createPageMetadata } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Profilim',
  path: '/profil'
});

/**
 * Sunucu tarafı oturum kapısı: geçersiz / iptal edilmiş oturumda içerik
 * akmadan (HTTP 307) giriş sayfasına yönlenir. İstemci kapısı (Firebase
 * durumu) ayrıca korunur.
 */
export default async function ProfileSettingsLayout({ children }: { children: React.ReactNode }) {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/profil');
  return <ProfileLayoutClient>{children}</ProfileLayoutClient>;
}
