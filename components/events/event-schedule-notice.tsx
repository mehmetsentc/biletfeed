import { AlertTriangle, CalendarClock } from 'lucide-react';
import type { MockEvent } from '@/lib/data/mock-events';

function formatTr(iso: string) {
  return new Date(iso).toLocaleString('tr-TR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Istanbul'
  });
}

/** İptal veya erteleme durumunda müşteriye eski/yeni tarihi ve yapılacakları gösterir. */
export function EventScheduleNotice({ event }: { event: MockEvent }) {
  if (event.status === 'cancelled') {
    return (
      <div role="alert" className="flex gap-3 rounded-2xl border border-red-500/40 bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950/30 dark:text-red-100">
        <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">Bu etkinlik iptal edildi.</p>
          <p className="mt-1">
            Yeni bilet satışı durduruldu. Biletiniz varsa iade talebinizi Profil → Destek bölümünden
            oluşturabilirsiniz; talebiniz kayıt altına alınır ve size bilgi verilir.
          </p>
        </div>
      </div>
    );
  }
  const last = event.scheduleHistory?.at(-1);
  if (!last) return null;
  return (
    <div role="status" className="flex gap-3 rounded-2xl border border-amber-500/40 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
      <CalendarClock className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">Bu etkinliğin tarihi değişti.</p>
        <p className="mt-1">
          Önceki tarih: <span className="line-through">{formatTr(last.fromStart)}</span> · Yeni tarih:{' '}
          <strong>{formatTr(last.toStart)}</strong>
        </p>
        <p className="mt-1">Mevcut biletleriniz yeni tarih için geçerlidir. Katılamayacaksanız Profil → Destek bölümünden talep oluşturun.</p>
      </div>
    </div>
  );
}
