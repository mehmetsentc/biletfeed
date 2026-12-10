'use client';

import { useState } from 'react';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';
import { Search, Ticket } from 'lucide-react';
import type { AdminTicketDto } from '@/lib/admin/ticket-dto';
import { StatusPill, type StatusTone } from '@/components/admin/control-center/ui';
import {
  AdminCard,
  AdminCardList,
  AdminTable,
  AdminTableError,
  AdminTableLoading,
  AdminTd,
  AdminTr,
  adminActionClass,
  adminDangerActionClass
} from '@/components/admin/control-center/data-table';

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  VALID: { label: 'Geçerli', tone: 'ok' },
  USED: { label: 'Kullanıldı', tone: 'info' },
  CANCELLED: { label: 'İptal', tone: 'neutral' },
  REFUNDED: { label: 'İade', tone: 'neutral' },
  EXPIRED: { label: 'Süresi doldu', tone: 'neutral' }
};

type Action = 'force_check_in' | 'cancel' | 'regenerate_qr';

const CONFIRM: Record<Action, string> = {
  force_check_in: 'Bu bilet için elle giriş kaydı oluşturulsun mu? Kapıda yeniden okutulduğunda kullanılmış görünür.',
  cancel: 'Bilet iptal edilsin mi? Bu işlem ödeme iadesi yapmaz ve geri alınamaz.',
  regenerate_qr: 'QR kodu yenilensin mi? Eski QR artık kapıda geçmez.'
};

/**
 * Bilet arama (istemci). Yanıt sunucuda güvenli biçime çevrilir: QR anahtarı
 * gelmez, e-posta yetkiye göre maskelidir. Eylem düğmeleri yalnız
 * tickets.manage yetkisinde görünür; uç da aynı yetkiyi ister.
 */
export function AdminTicketSearch({ canManage, sensitive }: { canManage: boolean; sensitive: boolean }) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<AdminTicketDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    const q = query.trim();
    if (q.length < 2) {
      setError('En az 2 karakter girin.');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/tickets?q=${encodeURIComponent(q)}`, { credentials: 'same-origin' });
      const data = (await res.json()) as { tickets?: AdminTicketDto[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Arama başarısız');
      setResults(data.tickets ?? []);
      setSearched(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Arama başarısız');
      setResults([]);
    } finally {
      setLoading(false);
    }
  }

  async function runAction(ticket: AdminTicketDto, action: Action) {
    if (!window.confirm(CONFIRM[action])) return;
    setBusy(`${ticket.id}-${action}`);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/admin/tickets/${ticket.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action })
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(data.error || data.message || 'İşlem başarısız');
      setMessage(
        action === 'regenerate_qr'
          ? `QR yenilendi: ${ticket.ticketCode}`
          : action === 'cancel'
            ? `Bilet iptal edildi: ${ticket.ticketCode}`
            : `Giriş kaydedildi: ${ticket.ticketCode}`
      );
      await search();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız');
    } finally {
      setBusy(null);
    }
  }

  const actions = (t: AdminTicketDto) =>
    canManage ? (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button type="button" className={adminActionClass} disabled={!!busy || t.status !== 'VALID'} onClick={() => void runAction(t, 'force_check_in')}>
          Elle giriş
        </button>
        <button type="button" className={adminActionClass} disabled={!!busy} onClick={() => void runAction(t, 'regenerate_qr')}>
          QR yenile
        </button>
        <button type="button" className={adminDangerActionClass} disabled={!!busy || t.status !== 'VALID'} onClick={() => void runAction(t, 'cancel')}>
          İptal et
        </button>
      </div>
    ) : (
      <span className="text-xs text-muted-foreground">Yetki yok</span>
    );

  const status = (s: string) => {
    const v = STATUS[s] ?? { label: s, tone: 'neutral' as const };
    return <StatusPill tone={v.tone}>{v.label}</StatusPill>;
  };

  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
      <form {...SAFE_FORM_PROPS} onSubmit={search} className="flex flex-col gap-2 border-b border-border p-4 sm:flex-row" role="search">
        <label className="relative flex-1">
          <span className="sr-only">Bilet ara</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={sensitive ? 'Bilet kodu, ad, e-posta veya QR anahtarı' : 'Bilet kodu veya katılımcı adı'}
            className="h-11 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-sm outline-none focus-visible:shadow-[var(--shadow-focus)]"
            autoComplete="off"
          />
        </label>
        <button
          type="submit"
          disabled={loading}
          className="h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground outline-none focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-60"
        >
          {loading ? 'Aranıyor…' : 'Ara'}
        </button>
      </form>

      <div aria-live="polite">
        {message && <p className="border-b border-border bg-[var(--bf-success-soft)] px-4 py-2 text-sm text-[var(--success-text)]">{message}</p>}
      </div>
      {error ? (
        <AdminTableError>{error}</AdminTableError>
      ) : loading ? (
        <AdminTableLoading rows={3} label="Biletler aranıyor" />
      ) : results.length === 0 ? (
        <div className="flex flex-col items-center gap-2 p-10 text-center">
          <Ticket className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm font-semibold text-foreground">{searched ? 'Eşleşen bilet yok' : 'Bilet aramak için yukarıya yazın'}</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {sensitive
              ? 'Bilet kodu, katılımcı adı, e-posta veya QR anahtarıyla arayabilirsiniz.'
              : 'E-posta ve QR anahtarıyla arama bilet yönetim yetkisi ister.'}
          </p>
        </div>
      ) : (
        <>
          <AdminTable
            caption="Bilet arama sonuçları"
            columns={[{ label: 'Kod' }, { label: 'Etkinlik' }, { label: 'Sahibi' }, { label: 'Durum' }, { label: 'Giriş', align: 'right' }, { srLabel: 'İşlemler' }]}
          >
            {results.map((t) => (
              <AdminTr key={t.id}>
                <AdminTd nowrap className="font-mono text-xs">{t.ticketCode}</AdminTd>
                <AdminTd>
                  <p className="line-clamp-1 font-medium">{t.eventTitle}</p>
                  <p className="text-xs text-muted-foreground">{t.ticketTypeName}</p>
                </AdminTd>
                <AdminTd>
                  <p>{t.holderName}</p>
                  <p className="text-xs text-muted-foreground">{t.holderEmail}</p>
                </AdminTd>
                <AdminTd>{status(t.status)}</AdminTd>
                <AdminTd align="right">{t.entryCount}</AdminTd>
                <AdminTd>{actions(t)}</AdminTd>
              </AdminTr>
            ))}
          </AdminTable>
          <AdminCardList>
            {results.map((t) => (
              <AdminCard
                key={t.id}
                title={t.eventTitle}
                meta={
                  <>
                    <p className="font-mono">{t.ticketCode} · {t.ticketTypeName}</p>
                    <p>{t.holderName} · {t.holderEmail}</p>
                    <p>Giriş: {t.entryCount}</p>
                  </>
                }
                badges={status(t.status)}
                actions={actions(t)}
              />
            ))}
          </AdminCardList>
        </>
      )}
    </section>
  );
}
