'use client';

import Link from 'next/link';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';

/**
 * E-posta bilgisi. Uygulamada güvenli bir e-posta değiştirme akışı
 * (Firebase doğrulaması + veritabanı eşlemesi) henüz yok; önceki sayfa
 * hiçbir şey kaydetmeden "güncellendi" gösteriyordu. Sahte form kaldırıldı.
 */
export default function EmailPage() {
  const { user, firebaseUser, loading } = useAuth();

  if (loading) {
    return <div className="h-48 max-w-2xl animate-pulse rounded-[var(--radius-card)] bg-muted" />;
  }
  const verified = firebaseUser?.emailVerified ?? false;

  return (
    <div className="max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">E-posta</h1>
        <p className="mt-1 text-sm text-muted-foreground">Biletleriniz ve bildirimler bu adrese gönderilir.</p>
      </header>
      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
        <p className="text-xs text-muted-foreground">Kayıtlı e-posta</p>
        <p className="mt-1 break-all text-lg font-semibold">{user?.email ?? '—'}</p>
        <p className="mt-3 flex items-center gap-1.5 text-sm font-medium">
          {verified ? (
            <>
              <CheckCircle2 className="size-4 text-[var(--success-text)]" aria-hidden />
              Doğrulandı
            </>
          ) : (
            <>
              <ShieldAlert className="size-4 text-[var(--warning-text)]" aria-hidden />
              Doğrulanmadı. Giriş e-postanızdaki doğrulama bağlantısını kullanın.
            </>
          )}
        </p>
      </section>
      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 text-sm shadow-[var(--shadow-sm)]">
        <h2 className="font-semibold">E-posta adresini değiştirmek</h2>
        <p className="mt-1 text-muted-foreground">
          Biletleriniz ve siparişleriniz e-posta adresinize bağlı olduğu için değişiklik şu an destek ekibi tarafından,
          kimlik doğrulamasıyla yapılıyor.
        </p>
        <Link href="/profil/destek" className="mt-2 inline-flex font-semibold text-[var(--bf-text-link)] hover:underline">
          Destek talebi oluştur →
        </Link>
      </section>
    </div>
  );
}
