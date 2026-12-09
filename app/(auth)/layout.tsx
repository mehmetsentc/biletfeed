import type { Metadata } from 'next';

// GÖREV 08 — Özel/kişisel sayfa: arama motorlarında indekslenmez.
export const metadata: Metadata = { robots: { index: false, follow: false } };

import { Suspense } from 'react';
import { AuthSessionRedirect } from '@/components/auth/auth-session-redirect';
import { GoogleAuthInit } from '@/components/auth/google-auth-init';
import { AppleAuthInit } from '@/components/auth/apple-auth-init';

export default function AuthLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <GoogleAuthInit />
      <AppleAuthInit />
      <Suspense fallback={null}>
        <AuthSessionRedirect />
      </Suspense>
      {children}
    </>
  );
}
