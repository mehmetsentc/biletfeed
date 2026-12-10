import { AvatarUpload } from '@/components/profile/avatar-upload';
import { ProfileInfoForm } from '../profile-info-form';
import { createPageMetadata } from '@/lib/seo/metadata';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Kişisel Bilgilerim',
  path: '/profil/bilgilerim'
});

export default function PersonalInfoPage() {
  return (
    <div className="max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Kişisel Bilgilerim</h1>
        <p className="mt-1 text-sm text-muted-foreground">Profil fotoğrafınız ve görünen adınız.</p>
      </header>
      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
        <h2 className="mb-4 text-sm font-semibold">Profil fotoğrafı</h2>
        <AvatarUpload />
      </section>
      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
        <ProfileInfoForm />
      </section>
    </div>
  );
}
