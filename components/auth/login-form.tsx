'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import { loginSchema, type LoginInput } from '@/lib/validations/auth';
import { useTranslations } from '@/components/providers';
import { getFirebaseAuthErrorMessage } from '@/lib/firebase/auth-errors';
import { readStoredGoogleAuthError } from '@/components/auth/google-auth-init';
import { readStoredAppleAuthError } from '@/components/auth/apple-auth-init';
import { AppleSignInButton } from '@/components/auth/apple-sign-in-button';

import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';
export function LoginForm() {
  const t = useTranslations();
  const { signIn, signInWithGoogle, signInWithApple, isConfigured, firebaseUser, loading: authLoading, sessionError } =
    useAuth();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const storedError =
      readStoredGoogleAuthError() ?? readStoredAppleAuthError();
    if (storedError) setError(storedError);
  }, []);

  useEffect(() => {
    if (sessionError) {
      setError(sessionError);
      setLoading(false);
    }
  }, [sessionError]);

  // firebaseUser dolu olsa bile (ör. Firebase girişi başarılı ama sunucu
  // oturumu kurulamadıysa) kullanıcıyı boş bir ekranda bırakmamak için
  // sessionError varken formu (hata mesajıyla birlikte) göstermeye devam
  // ediyoruz. Aksi halde "non-responsive" ekran App Store reviewer'ının
  // karşılaştığı sorunlardan biriydi.
  const showLoginForm = !authLoading && (!firebaseUser || !!sessionError);

  const {
    register,
    handleSubmit,
    formState: { errors }
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema)
  });

  useEffect(() => {
    // Yönlendirme olmazsa loading sonsuza kadar kalmasın
    if (firebaseUser && !authLoading) {
      const timer = window.setTimeout(() => setLoading(false), 12_000);
      return () => window.clearTimeout(timer);
    }
  }, [firebaseUser, authLoading]);

  const onSubmit = async (data: LoginInput) => {
    if (!isConfigured) {
      setError('Firebase yapılandırması eksik. .env.local dosyasını kontrol edin.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await signIn(data.email, data.password);
      // AuthProvider oturumu kurar, AuthSessionRedirect yönlendirir
    } catch (err) {
      setError(getFirebaseAuthErrorMessage(err, 'E-posta veya şifre hatalı'));
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (!isConfigured) {
      setError('Firebase yapılandırması eksik. .env.local dosyasını kontrol edin.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await signInWithGoogle();
      if (result.mode === 'redirect') {
        window.setTimeout(() => setLoading(false), 8_000);
        return;
      }
    } catch (err) {
      setError(
        getFirebaseAuthErrorMessage(err, 'Google ile giriş başarısız oldu')
      );
      setLoading(false);
    }
  };

  const handleAppleLogin = async () => {
    if (!isConfigured) {
      setError('Firebase yapılandırması eksik. .env.local dosyasını kontrol edin.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await signInWithApple();
      if (result.mode === 'redirect') {
        window.setTimeout(() => setLoading(false), 8_000);
        return;
      }
    } catch (err) {
      setError(
        getFirebaseAuthErrorMessage(err, 'Apple ile giriş başarısız oldu', 'apple')
      );
      setLoading(false);
    }
  };

  // Popup sonrası oturum hazırlanırken yükleme göstergesini koru
  const socialInProgress = loading && !error;

  if (!showLoginForm) {
    return null;
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">{t.auth.loginTitle}</CardTitle>
        <CardDescription>{t.auth.loginSubtitle}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <form {...SAFE_FORM_PROPS} onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">{t.auth.email}</Label>
            <Input
              id="email"
              type="email"
              placeholder="ornek@email.com"
              {...register('email')}
              aria-invalid={!!errors.email}
            />
            {errors.email && (
              <p className="text-sm text-destructive">{errors.email.message}</p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">{t.auth.password}</Label>
              <Link
                href="/sifremi-unuttum"
                className="text-sm text-[var(--bf-accent-ink)] hover:underline"
              >
                {t.auth.forgotPassword}
              </Link>
            </div>
            <Input
              id="password"
              type="password"
              {...register('password')}
              aria-invalid={!!errors.password}
            />
            {errors.password && (
              <p className="text-sm text-destructive">
                {errors.password.message}
              </p>
            )}
          </div>

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t.common.loading : t.auth.loginButton}
          </Button>
        </form>

        <div className="relative">
          <div className="absolute inset-0 flex items-center">
            <span className="w-full border-t" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-card px-2 text-muted-foreground">{t.common.or}</span>
          </div>
        </div>

        <Button
          variant="outline"
          className="w-full"
          onClick={handleGoogleLogin}
          disabled={socialInProgress}
          type="button"
        >
          {socialInProgress ? 'Google ile giriş yapılıyor…' : t.auth.googleLogin}
        </Button>

        <AppleSignInButton
          label={t.auth.appleLogin}
          loadingLabel="Apple ile giriş yapılıyor…"
          loading={socialInProgress}
          onClick={handleAppleLogin}
        />

        <p className="text-center text-sm text-muted-foreground">
          {t.auth.noAccount}{' '}
          <Link href="/kayit" className="font-medium text-[var(--bf-accent-ink)] underline underline-offset-4">
            {t.nav.register}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
