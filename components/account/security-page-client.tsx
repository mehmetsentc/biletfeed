'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, KeyRound, LogOut, Mail, MonitorSmartphone, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { ChangePasswordDialog } from '@/components/account/change-password-dialog';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';

const PROVIDER_LABEL: Record<string, string> = {
  password: 'E-posta ve şifre',
  'google.com': 'Google',
  'apple.com': 'Apple'
};

/**
 * Güvenlik ve oturumlar. Mevcut Firebase Auth ve oturum iptali kullanılır;
 * cihaz listesi API'si olmadığı için cihaz listesi gösterilmez.
 */
export function SecurityPageClient() {
  const { user, firebaseUser, signOut } = useAuth();
  const params = useSearchParams();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState<'one' | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (params.get('sifre') === '1') setPasswordOpen(true);
  }, [params]);

  const providers = firebaseUser?.providerData.map((p) => p.providerId) ?? [];
  const hasPassword = providers.includes('password');
  const verified = firebaseUser?.emailVerified ?? false;

  async function signOutHere() {
    setBusy('one');
    setError(null);
    const serverRevoked = await signOut();
    if (!serverRevoked) {
      setError(
        'Bu cihazdan çıkış yapıldı ancak oturumun sunucuda kapandığı doğrulanamadı. Ortak bir cihazdaysanız tekrar giriş yapıp "Tüm cihazlardan çıkış" kullanın.'
      );
      setBusy(null);
      return;
    }
    window.location.assign('/giris');
  }

  async function signOutEverywhere() {
    setBusy('all');
    setError(null);
    const res = await fetch('/api/auth/revoke-all-sessions', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store'
    }).catch(() => null);
    if (!res?.ok) {
      setError('Oturumlar kapatılamadı. Hiçbir oturum değişmedi; lütfen tekrar deneyin.');
      setBusy(null);
      setConfirmAll(false);
      return;
    }
    await signOut();
    window.location.assign('/giris?bilgi=tum-oturumlar-kapatildi');
  }

  return (
    <div className="max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Güvenlik ve Oturumlar</h1>
        <p className="mt-1 text-sm text-muted-foreground">Giriş yönteminiz, şifreniz ve açık oturumlarınız.</p>
      </header>

      {error && (
        <p role="alert" className="rounded-xl bg-[var(--bf-danger-soft)] px-4 py-3 text-sm text-[var(--danger-text)]">
          {error}
        </p>
      )}

      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Mail className="size-4" aria-hidden />
          E-posta ve giriş yöntemi
        </h2>
        <dl className="mt-3 space-y-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">E-posta</dt>
            <dd className="font-medium break-all">{user?.email ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Doğrulama</dt>
            <dd className="flex items-center gap-1.5 font-medium">
              {verified ? (
                <>
                  <CheckCircle2 className="size-4 text-[var(--success-text)]" aria-hidden />
                  Doğrulandı
                </>
              ) : (
                <>
                  <ShieldAlert className="size-4 text-[var(--warning-text)]" aria-hidden />
                  Doğrulanmadı
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Giriş yöntemi</dt>
            <dd className="font-medium">{providers.map((p) => PROVIDER_LABEL[p] ?? p).join(', ') || '—'}</dd>
          </div>
        </dl>
        <Link href="/profil/email" className="mt-3 inline-flex text-sm font-semibold text-[var(--bf-text-link)] hover:underline">
          E-posta ayrıntıları →
        </Link>
      </section>

      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <KeyRound className="size-4" aria-hidden />
          Şifre
        </h2>
        {hasPassword ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">Şifrenizi değiştirmek için mevcut şifrenizi girmeniz gerekir.</p>
            <Button variant="outline" className="mt-3 min-h-11" onClick={() => setPasswordOpen(true)}>
              Şifreyi değiştir
            </Button>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            Hesabınıza {providers.map((p) => PROVIDER_LABEL[p] ?? p).join(' / ') || 'sosyal giriş'} ile giriyorsunuz; şifre
            o hesap tarafından yönetilir.
          </p>
        )}
      </section>

      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <MonitorSmartphone className="size-4" aria-hidden />
          Oturumlar
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Cihaz listesi şu an gösterilemiyor. Bir cihazınızı kaybettiyseniz veya ortak bir bilgisayarda oturum açık kaldıysa
          tüm cihazlardan çıkış yapın.
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button variant="outline" className="min-h-11 gap-2" disabled={busy !== null} onClick={() => void signOutHere()}>
            <LogOut className="size-4" aria-hidden />
            {busy === 'one' ? 'Çıkış yapılıyor…' : 'Bu cihazdan çıkış'}
          </Button>
          <Button variant="destructive" className="min-h-11 gap-2" disabled={busy !== null} onClick={() => setConfirmAll(true)}>
            <MonitorSmartphone className="size-4" aria-hidden />
            Tüm cihazlardan çıkış
          </Button>
        </div>
      </section>

      <section className="rounded-[var(--radius-card)] border border-border bg-card p-5 text-sm shadow-[var(--shadow-sm)]">
        <h2 className="font-semibold">Hesabı kapatma</h2>
        <p className="mt-1 text-muted-foreground">
          Hesap kapatma talebinizi destek üzerinden iletebilirsiniz; talep bir destek kaydı olarak işlenir.
        </p>
        <Link href="/profil/destek" className="mt-2 inline-flex font-semibold text-[var(--bf-text-link)] hover:underline">
          Destek talebi oluştur →
        </Link>
      </section>

      <AlertDialog open={confirmAll} onOpenChange={(o) => busy === null && setConfirmAll(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tüm cihazlardan çıkış yapılsın mı?</AlertDialogTitle>
            <AlertDialogDescription>
              Bu cihaz dahil, hesabınızın açık olduğu tüm tarayıcı ve uygulamalardaki oturumlar kapatılır. Tekrar giriş yapmanız
              gerekir.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== null}>Vazgeç</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy !== null}
              onClick={(e) => {
                e.preventDefault();
                void signOutEverywhere();
              }}
            >
              {busy === 'all' ? 'Kapatılıyor…' : 'Tüm oturumları kapat'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </div>
  );
}
