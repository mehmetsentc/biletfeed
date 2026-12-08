import Link from 'next/link';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { ensureDbConnection } from '@/lib/db/prisma';
import { getCoverageReport, type CoverageFilters } from '@/lib/discovery/admin-report';
import { TURKEY_PROVINCES } from '@/lib/discovery/provinces';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { adminHref } from '@/lib/config/domain';

export const dynamic = 'force-dynamic';

const REGIONS = ['Marmara', 'Ege', 'Akdeniz', 'İç Anadolu', 'Karadeniz', 'Doğu Anadolu', 'Güneydoğu Anadolu'];
const PLATFORMS = ['internal', 'BUBILET', 'PASSO', 'BILETINO', 'BILETIX', 'BILETIMO', 'GECCE', 'IZMIR_ACIK_VERI', 'TICKETMASTER'];

function parseDate(v?: string): Date | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00+03:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

type SP = {
  il?: string;
  bolge?: string;
  ilce?: string;
  kategori?: string;
  platform?: string;
  baslangic?: string;
  bitis?: string;
  durum?: string;
  sadece?: string;
};

export default async function AdminCoveragePage({ searchParams }: { searchParams: Promise<SP> }) {
  await enforceAdminPageAccess('/admin/etkinlikler/kapsama');
  const sp = await searchParams;
  const filters: CoverageFilters = {
    province: sp.il || undefined,
    region: sp.bolge || undefined,
    district: sp.ilce || undefined,
    category: sp.kategori || undefined,
    platform: sp.platform || undefined,
    from: parseDate(sp.baslangic),
    to: parseDate(sp.bitis),
    status: sp.durum === 'pending' || sp.durum === 'all' ? sp.durum : 'published'
  };
  await ensureDbConnection();
  const report = await getCoverageReport(filters);
  const rows = sp.sadece === 'bos' ? report.rows.filter((r) => !r.hasData) : report.rows;
  const topCategories = report.categories.slice(0, 8);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Kapsama Raporu — 81 il</h1>
          <p className="text-sm text-muted-foreground">
            Yalnızca veritabanındaki gerçek etkinlikler sayılır; veri olmayan iller &ldquo;veri yok&rdquo; olarak
            gösterilir. 81 il sözlüğünün varlığı kapsama anlamına gelmez.
          </p>
        </div>
        <Button variant="outline" asChild>
          <Link href={adminHref('/etkinlikler/kaynaklar')}>Kaynak kontrol merkezi</Link>
        </Button>
      </div>

      <form className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3 text-sm sm:grid-cols-4 lg:grid-cols-8" method="get">
        <select name="il" defaultValue={sp.il ?? ''} className="rounded border border-border bg-background p-1.5" aria-label="İl">
          <option value="">Tüm iller</option>
          {TURKEY_PROVINCES.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.name}
            </option>
          ))}
        </select>
        <select name="bolge" defaultValue={sp.bolge ?? ''} className="rounded border border-border bg-background p-1.5" aria-label="Bölge">
          <option value="">Tüm bölgeler</option>
          {REGIONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <input name="ilce" defaultValue={sp.ilce ?? ''} placeholder="İlçe (mekan adresi)" className="rounded border border-border bg-background p-1.5" aria-label="İlçe" />
        <select name="kategori" defaultValue={sp.kategori ?? ''} className="rounded border border-border bg-background p-1.5" aria-label="Kategori">
          <option value="">Tüm kategoriler</option>
          {report.categories.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
        <select name="platform" defaultValue={sp.platform ?? ''} className="rounded border border-border bg-background p-1.5" aria-label="Platform">
          <option value="">Tüm platformlar</option>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p === 'internal' ? 'BiletFeed (iç)' : p}
            </option>
          ))}
        </select>
        <input type="date" name="baslangic" defaultValue={sp.baslangic ?? ''} className="rounded border border-border bg-background p-1.5" aria-label="Başlangıç" />
        <input type="date" name="bitis" defaultValue={sp.bitis ?? ''} className="rounded border border-border bg-background p-1.5" aria-label="Bitiş" />
        <select name="durum" defaultValue={sp.durum ?? 'published'} className="rounded border border-border bg-background p-1.5" aria-label="Durum">
          <option value="published">Yayında</option>
          <option value="pending">İncelemede</option>
          <option value="all">Hepsi</option>
        </select>
        <label className="col-span-2 flex items-center gap-2 text-xs">
          <input type="checkbox" name="sadece" value="bos" defaultChecked={sp.sadece === 'bos'} /> Yalnızca boş iller (boşluklar)
        </label>
        <div className="col-span-2 flex gap-2">
          <Button type="submit" size="sm">
            Filtrele
          </Button>
          <Button type="button" size="sm" variant="ghost" asChild>
            <Link href={adminHref('/etkinlikler/kapsama')}>Sıfırla</Link>
          </Button>
        </div>
      </form>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border p-3">
          <div className="text-xs text-muted-foreground">Verisi olan il</div>
          <div className="text-xl font-semibold">{report.totals.provincesWithData}</div>
        </div>
        <div className="rounded-lg border border-border p-3">
          <div className="text-xs text-muted-foreground">Veri yok (boşluk)</div>
          <div className="text-xl font-semibold">{report.totals.provincesWithoutData}</div>
        </div>
        <div className="rounded-lg border border-border p-3">
          <div className="text-xs text-muted-foreground">Doğrulanmış yaklaşan</div>
          <div className="text-xl font-semibold">{report.totals.verifiedUpcoming}</div>
        </div>
        <div className="rounded-lg border border-border p-3">
          <div className="text-xs text-muted-foreground">Konumu bilinmeyen (inceleme)</div>
          <div className="text-xl font-semibold">{report.totals.locationUnknownOpen}</div>
        </div>
      </section>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2">Plaka</th>
              <th className="p-2">İl</th>
              <th className="p-2">Bölge</th>
              <th className="p-2 text-right">Doğrulanmış yaklaşan</th>
              <th className="p-2 text-right">İncelemede</th>
              <th className="p-2 text-right">Çok kaynaklı</th>
              <th className="p-2 text-right">3+ gün görülmeyen</th>
              {topCategories.map((c) => (
                <th key={c.slug} className="p-2 text-right">
                  {c.name}
                </th>
              ))}
              <th className="p-2">Platform</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.slug} className="border-t border-border">
                <td className="p-2 tabular-nums">{String(r.plate).padStart(2, '0')}</td>
                <td className="p-2 font-medium">{r.name}</td>
                <td className="p-2 text-xs text-muted-foreground">{r.region}</td>
                {r.hasData ? (
                  <>
                    <td className="p-2 text-right tabular-nums">{r.verifiedUpcoming}</td>
                    <td className="p-2 text-right tabular-nums">{r.pendingReview}</td>
                    <td className="p-2 text-right tabular-nums">{report.multiSourceAvailable ? r.multiSource : '—'}</td>
                    <td className="p-2 text-right tabular-nums">{r.staleOver3Days}</td>
                    {topCategories.map((c) => (
                      <td key={c.slug} className="p-2 text-right tabular-nums">
                        {r.byCategory[c.slug] ?? 0}
                      </td>
                    ))}
                    <td className="p-2 text-xs">
                      {Object.entries(r.byPlatform)
                        .map(([p, n]) => `${p} ${n}`)
                        .join(' · ')}
                    </td>
                  </>
                ) : (
                  <td className="p-2" colSpan={5 + topCategories.length}>
                    <Badge variant="secondary">Veri yok</Badge>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
