/**
 * GÖREV 08 — JS paket bütçesi (regresyon koruması, ücretsiz).
 *
 * `next build` sonrası çalıştırın:  npx tsx scripts/check-bundle-budget.ts
 * Her rota için kök layout + site layout + sayfa parçalarının gzip toplamını ölçer
 * ve bütçeyi aşarsa çıkış kodu 1 döner. Bütçeler 2026-12-08 ölçümünün (272–279 KiB) ~%5 üstüdür;
 * bilinçli bir artışta bütçeyi gerekçesiyle birlikte güncelleyin.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const NEXT_DIR = join(process.cwd(), '.next');

/** Rota anahtarı (app-build-manifest) → KiB (gzip) */
  // GÖREV 08.1 sonrası ölçüm: 217/212/211/210/212 KiB — ~%8 pay bırakıldı (önce 295/290).
const BUDGETS_KIB: Record<string, number> = {
  '/(site)/(home)/page': 235,
  '/(site)/etkinlik/[slug]/page': 230,
  '/(site)/feed/page': 230,
  '/(site)/feed/[slug]/page': 230,
  '/(site)/etkinlikler/page': 230
};

const LAYOUTS = ['/layout', '/(site)/layout'];

function main() {
  const manifest = JSON.parse(readFileSync(join(NEXT_DIR, 'app-build-manifest.json'), 'utf8')) as {
    pages: Record<string, string[]>;
  };
  const sizeCache = new Map<string, number>();
  const gz = (file: string) => {
    let size = sizeCache.get(file);
    if (size === undefined) {
      size = gzipSync(readFileSync(join(NEXT_DIR, file)), { level: 6 }).length;
      sizeCache.set(file, size);
    }
    return size;
  };

  let failed = false;
  for (const [route, budget] of Object.entries(BUDGETS_KIB)) {
    const entries = [...LAYOUTS, route].map((key) => manifest.pages[key]);
    if (entries.some((e) => !e)) {
      console.error(`✗ ${route}: manifest'te yok (rota adı değişti mi?)`);
      failed = true;
      continue;
    }
    const files = new Set(entries.flat().filter((f) => f.endsWith('.js')));
    const kib = Math.round([...files].reduce((sum, f) => sum + gz(f), 0) / 1024);
    const ok = kib <= budget;
    if (!ok) failed = true;
    console.log(`${ok ? '✓' : '✗'} ${route}: ${kib} KiB gzip (bütçe ${budget} KiB)`);
  }
  process.exit(failed ? 1 : 0);
}

main();
