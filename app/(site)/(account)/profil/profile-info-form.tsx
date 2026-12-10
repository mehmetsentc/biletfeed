'use client';

import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { useAuth } from '@/components/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';
import { clearLegacyProfileExtras } from '@/lib/account/profile-storage';

/** Sunucu şemasıyla aynı sınırlar (`PATCH /api/users/profile`). */
const nameSchema = z.string().trim().min(1, 'Ad soyad boş olamaz').max(100, 'En fazla 100 karakter');

/**
 * Kişisel bilgiler — yalnız sunucuda saklanan alanlar düzenlenir (görünen ad).
 * Telefon, doğum tarihi, TC kimlik ve fatura alanları eskiden yalnız bu
 * tarayıcıya yazılıyordu ve hiçbir yerde kullanılmıyordu; kaldırıldı.
 */
export function ProfileInfoForm() {
  const { user, syncSession } = useAuth();
  const initial = user?.displayName ?? '';
  const [name, setName] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [savedName, setSavedName] = useState(initial);

  useEffect(() => {
    setName(user?.displayName ?? '');
    setSavedName(user?.displayName ?? '');
    if (user?.uid) clearLegacyProfileExtras(user.uid);
  }, [user?.uid, user?.displayName]);

  const dirty = name.trim() !== savedName.trim();
  const validation = useMemo(() => nameSchema.safeParse(name), [name]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function save() {
    if (!validation.success) return;
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch('/api/users/profile', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: validation.data })
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Profil güncellenemedi');
      }
      setSavedName(validation.data);
      setStatus({ kind: 'ok', text: 'Bilgileriniz kaydedildi.' });
      void syncSession();
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : 'Profil güncellenemedi' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      {...SAFE_FORM_PROPS}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-5"
      noValidate
    >
      <div className="space-y-2">
        <Label htmlFor="profile-name">Ad soyad</Label>
        <Input
          id="profile-name"
          name="displayName"
          autoComplete="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setStatus(null);
          }}
          aria-invalid={!validation.success}
          aria-describedby="profile-name-hint"
          className="h-11 text-base md:text-sm"
        />
        <p id="profile-name-hint" className={!validation.success ? 'text-xs text-[var(--danger-text)]' : 'text-xs text-muted-foreground'}>
          {!validation.success ? validation.error.issues[0]?.message : 'Biletlerde ve değerlendirmelerde görünen adınız.'}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="profile-email">E-posta</Label>
        <Input id="profile-email" value={user?.email ?? ''} readOnly disabled className="h-11 text-base md:text-sm" />
        <p className="text-xs text-muted-foreground">
          E-posta bilgisi <a href="/profil/email" className="font-semibold text-[var(--bf-text-link)] hover:underline">E-posta</a> sayfasında.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button type="submit" className="min-h-11" disabled={saving || !dirty || !validation.success}>
          {saving ? 'Kaydediliyor…' : 'Kaydet'}
        </Button>
        {dirty && !saving && <span className="text-xs text-[var(--warning-text)]">Kaydedilmemiş değişiklik var</span>}
        {status && (
          <span role={status.kind === 'error' ? 'alert' : 'status'} className={status.kind === 'error' ? 'text-sm text-[var(--danger-text)]' : 'text-sm text-[var(--success-text)]'}>
            {status.text}
          </span>
        )}
      </div>
    </form>
  );
}
