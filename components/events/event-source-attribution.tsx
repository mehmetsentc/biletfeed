import { getSourceByPlatform } from '@/lib/discovery/sources';

/**
 * Açık veri / ortak kaynak atfı (GÖREV 06.3). Metin ve bağlantılar kaynak
 * envanterindeki lisans kaydından gelir; resmî ortaklık ima edilmez.
 */
export function EventSourceAttribution({ platform }: { platform?: string | null }) {
  const def = getSourceByPlatform(platform as never);
  if (!def || !def.legal.attributionRequired || !def.legal.attributionText) return null;
  return (
    <section
      className="rounded-2xl border border-border bg-card p-5 text-xs leading-relaxed text-muted-foreground md:p-6"
      data-testid="event-source-attribution"
    >
      <h2 className="mb-2 text-sm font-semibold text-foreground">Veri kaynağı</h2>
      <p>{def.legal.attributionText}</p>
      {def.legal.attributionLinks.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {def.legal.attributionLinks.map((l) => (
            <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">
              {l.label}
            </a>
          ))}
        </p>
      )}
      <p className="mt-2">
        BiletFeed bu kurumun resmî ortağı değildir; bilgiler kaynaktan derlenmiştir ve değişmiş olabilir. Katılım öncesi
        kaynağı kontrol edin.
      </p>
    </section>
  );
}
