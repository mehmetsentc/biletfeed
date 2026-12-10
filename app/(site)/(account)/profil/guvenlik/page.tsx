import { Suspense } from 'react';
import { SecurityPageClient } from '@/components/account/security-page-client';
import { createPageMetadata } from '@/lib/seo/metadata';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Güvenlik ve Oturumlar',
  path: '/profil/guvenlik'
});

export default function SecurityPage() {
  return (
    <Suspense fallback={<div className="h-64 max-w-2xl animate-pulse rounded-[var(--radius-card)] bg-muted" />}>
      <SecurityPageClient />
    </Suspense>
  );
}
