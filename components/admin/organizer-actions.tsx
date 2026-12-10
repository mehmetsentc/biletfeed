'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { adminActionClass, adminDangerActionClass } from '@/components/admin/control-center/data-table';
import { formatCommissionRatePercent } from '@/lib/config/commission';

type Status = 'approved' | 'pending' | 'suspended';

/**
 * Organizatör yönetim eylemleri (yalnız organizers.manage ile render edilir;
 * PATCH ucu da aynı yetkiyi ister). Her eylem onay ister; hata gösterilir,
 * başarıda sayfa sunucudan yeniden okunur.
 */
export function OrganizerActions({
  id,
  name,
  status,
  verified,
  commissionRate,
  defaultCommissionRate
}: {
  id: string;
  name: string;
  status: Status;
  verified: boolean;
  commissionRate: number | null;
  defaultCommissionRate: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [rateInput, setRateInput] = useState(commissionRate == null ? '' : formatCommissionRatePercent(commissionRate));

  async function patch(body: Record<string, unknown>, confirmText: string) {
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/organizers/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body)
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Güncellenemedi');
      setEditing(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Güncellenemedi');
    } finally {
      setBusy(false);
    }
  }

  function saveRate() {
    const raw = rateInput.trim().replace(',', '.');
    if (raw === '') {
      void patch({ commissionRate: null }, `${name} için varsayılan hizmet bedeli (%${formatCommissionRatePercent(defaultCommissionRate)}) kullanılsın mı?`);
      return;
    }
    const pct = Number.parseFloat(raw);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      setError('Hizmet bedeli 0 ile 100 arasında olmalı.');
      return;
    }
    void patch({ commissionRate: pct / 100 }, `${name} için hizmet bedeli %${pct} olarak ayarlansın mı? Yeni siparişlere uygulanır.`);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {status !== 'approved' && (
          <button type="button" disabled={busy} className={adminActionClass} onClick={() => void patch({ status: 'approved' }, `${name} onaylansın mı?`)}>
            Onayla
          </button>
        )}
        {status !== 'pending' && (
          <button type="button" disabled={busy} className={adminActionClass} onClick={() => void patch({ status: 'pending' }, `${name} beklemeye alınsın mı?`)}>
            Beklemeye al
          </button>
        )}
        {status !== 'suspended' && (
          <button type="button" disabled={busy} className={adminDangerActionClass} onClick={() => void patch({ status: 'suspended' }, `${name} askıya alınsın mı? Organizatör paneline erişimi etkilenir.`)}>
            Askıya al
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          className={adminActionClass}
          onClick={() =>
            void patch(
              { verified: !verified },
              verified ? `${name} için işletme doğrulaması kaldırılsın mı? Ücretli satış onayı etkilenir.` : `${name} işletme olarak doğrulansın mı?`
            )
          }
        >
          {verified ? 'Doğrulamayı kaldır' : 'İşletmeyi doğrula'}
        </button>
        <button type="button" disabled={busy} className={adminActionClass} onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
          Hizmet bedeli
        </button>
      </div>
      {editing && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border p-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Hizmet bedeli (%) — boş: varsayılan %{formatCommissionRatePercent(defaultCommissionRate)}
            <input
              inputMode="decimal"
              value={rateInput}
              onChange={(e) => setRateInput(e.target.value)}
              className="h-10 w-40 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
            />
          </label>
          <button type="button" disabled={busy} className={adminActionClass} onClick={saveRate}>
            Kaydet
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--danger-text)]">
          {error}
        </p>
      )}
    </div>
  );
}
