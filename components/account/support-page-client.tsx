'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/components/providers/auth-provider';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';
import { cn } from '@/lib/utils';

const MAX_LENGTH = 1000;
const MIN_LENGTH = 10;

export type SupportOrderOption = { shortId: string; title: string };

const CATEGORIES = [
  { value: 'refund', label: 'İade / iptal', description: 'Bilet iadesi veya etkinlik iptaliyle ilgili' },
  { value: 'other', label: 'Diğer', description: 'Hesap, bilet, giriş veya başka bir konu' }
] as const;

/**
 * Destek talebi — mevcut `POST /api/support` (kategori + metin). Sipariş
 * referansı ayrı bir alan olmadığından, seçilirse metnin başına eklenir;
 * seçenekler yalnız kullanıcının kendi siparişleridir. Başarı yalnız sunucu
 * talep kaydını döndürdüğünde gösterilir; çift gönderim engellenir.
 */
export function SupportPageClient({ orders }: { orders: SupportOrderOption[] }) {
  const { isConfigured } = useAuth();
  const [category, setCategory] = useState<'refund' | 'other'>('other');
  const [orderRef, setOrderRef] = useState('');
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdRef, setCreatedRef] = useState<string | null>(null);
  const inFlight = useRef(false);

  const prefix = orderRef ? `[Sipariş ${orderRef}] ` : '';
  const room = MAX_LENGTH - prefix.length;
  const tooShort = body.trim().length < MIN_LENGTH;

  async function submit() {
    if (inFlight.current) return;
    setError('');
    if (tooShort) {
      setError(`Mesajınız en az ${MIN_LENGTH} karakter olmalı.`);
      return;
    }
    if (!isConfigured) {
      setError('Destek sistemi şu an kullanılamıyor. Talebiniz gönderilmedi.');
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, body: `${prefix}${body.trim()}`.slice(0, MAX_LENGTH) })
      });
      const data = (await res.json().catch(() => ({}))) as { ticket?: { id: string }; error?: string };
      if (!res.ok || !data.ticket?.id) throw new Error(data.error || 'Destek talebi gönderilemedi');
      setCreatedRef(data.ticket.id.slice(0, 8).toUpperCase());
      setBody('');
      setOrderRef('');
      setCategory('other');
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'Destek talebi gönderilemedi'}. Talebiniz kaydedilmedi; tekrar deneyebilirsiniz.`);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  if (createdRef) {
    return (
      <section role="status" className="rounded-[var(--radius-card)] border border-border bg-card p-6 shadow-[var(--shadow-sm)]">
        <CheckCircle2 className="size-8 text-[var(--success-text)]" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold">Talebiniz alındı</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Talep numaranız <span className="font-mono font-semibold text-foreground">{createdRef}</span>. Yanıtımız hesabınızdaki
          e-posta adresine gelir.
        </p>
        <Button variant="outline" className="mt-4 min-h-11" onClick={() => setCreatedRef(null)}>
          Yeni talep oluştur
        </Button>
      </section>
    );
  }

  return (
    <form
      {...SAFE_FORM_PROPS}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-6 rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-sm)] md:p-6"
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Konu</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {CATEGORIES.map((c) => (
            <label
              key={c.value}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm has-[:focus-visible]:shadow-[var(--shadow-focus)]',
                category === c.value ? 'border-foreground bg-[var(--bf-muted-surface)]' : 'border-border'
              )}
            >
              <input
                type="radio"
                name="category"
                value={c.value}
                checked={category === c.value}
                onChange={() => setCategory(c.value)}
                className="mt-0.5 size-4 accent-current"
              />
              <span>
                <span className="block font-medium">{c.label}</span>
                <span className="block text-xs text-muted-foreground">{c.description}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {orders.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="support-order">İlgili sipariş (isteğe bağlı)</Label>
          <select
            id="support-order"
            name="orderRef"
            value={orderRef}
            onChange={(e) => setOrderRef(e.target.value)}
            className="h-11 w-full rounded-xl border border-border bg-background px-3 text-base md:text-sm"
          >
            <option value="">Sipariş seçilmedi</option>
            {orders.map((o) => (
              <option key={o.shortId} value={o.shortId}>
                {o.shortId} — {o.title}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="support-body">Mesajınız</Label>
        <textarea
          id="support-body"
          name="body"
          value={body}
          onChange={(e) => {
            setBody(e.target.value.slice(0, room));
            setError('');
          }}
          rows={7}
          aria-describedby="support-body-hint"
          aria-invalid={Boolean(error) && tooShort}
          placeholder="Sorununuzu kısaca anlatın. Kart veya şifre bilgisi yazmayın."
          className="w-full resize-y rounded-xl border border-border bg-background px-4 py-3 text-base outline-none placeholder:text-muted-foreground focus-visible:shadow-[var(--shadow-focus)] md:text-sm"
        />
        <div id="support-body-hint" className="flex justify-between gap-4 text-xs text-muted-foreground">
          <span>En az {MIN_LENGTH} karakter.</span>
          <span className="tabular-nums">
            {body.length}/{room}
          </span>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-[var(--bf-danger-soft)] px-4 py-3 text-sm text-[var(--danger-text)]">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Button type="submit" disabled={submitting} className="min-h-12 rounded-full px-8 font-semibold">
          {submitting ? 'Gönderiliyor…' : 'Talebi gönder'}
        </Button>
        <Link href="/yardim" className="text-sm font-semibold text-[var(--bf-text-link)] hover:underline">
          Önce yardım sayfalarına bakın →
        </Link>
      </div>
    </form>
  );
}
