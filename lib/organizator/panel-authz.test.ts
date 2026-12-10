/**
 * Organizer Studio yetki regresyonu (statik). Sunucu tarafı korumaların
 * tasarım değişiklikleri sırasında kaldırılmadığını doğrular. Gerçek
 * oturumlu A/B izolasyon testi değildir (o staging'de ayrıca yapılır).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

function walk(dir: string, name: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    if (/ \d\.\w+$/.test(entry) || / \d$/.test(entry)) continue; // iCloud kopyaları
    const rel = join(dir, entry);
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, name, out);
    else if (entry === name) out.push(rel);
  }
  return out;
}

const PANEL = 'app/organizator-panel/(terminal)';

describe('Organizer Studio yetki regresyonu', () => {
  it('panel düzeni sunucuda panel oturumu doğrular', () => {
    const layout = read(`${PANEL}/layout.tsx`);
    expect(layout).toContain('verifyOrganizerPanelSession');
    expect(layout).toMatch(/redirect\(/);
  });

  it('veri okuyan panel sayfaları organizatörü sunucuda çözer', () => {
    const pages = walk(PANEL, 'page.tsx').filter(
      (p) => !p.includes('/yardim') && !p.includes('/tarayici')
    );
    expect(pages.length).toBeGreaterThan(10);
    for (const p of pages) {
      const src = read(p);
      expect(src, p).toMatch(/requireOrganizer|verifyOrganizerPanelSession/);
    }
  });

  it('etkinlik bazlı panel sorguları organizatör kimliğiyle kapsanır', () => {
    for (const p of [
      `${PANEL}/etkinlik/[id]/duzenle/page.tsx`,
      `${PANEL}/davetiyeler/page.tsx`
    ]) {
      expect(read(p), p).toMatch(/organizerId:\s*organizer\.id/);
    }
    expect(read(`${PANEL}/etkinlik/[id]/page.tsx`)).toContain('getOrganizerEventDetail(organizer.id');
    expect(read(`${PANEL}/etkinlikler/page.tsx`)).toContain('listOrganizerEventsDetailed(organizer.id)');
    expect(read(`${PANEL}/baslangic/page.tsx`)).toContain('listOrganizerEventsDetailed(organizer.id)');
  });

  it('organizatör API uçlarının hepsi sunucu oturumu çözer', () => {
    const routes = walk('app/api/organizer', 'route.ts');
    expect(routes.length).toBeGreaterThan(20);
    const guard =
      /resolveOrganizerSession|requireOrganizerSession|requireOrganizerApi|getOrganizerForSession|requireOrganizer\b|resolveScannerContext|verifyOrganizerPanelSession/;
    for (const r of routes) expect(read(r), r).toMatch(guard);
  });

  it('varsayılan panel doğrulaması kapı kodu (scanner) oturumunu reddetmeye devam eder', () => {
    const session = read('lib/auth/session.ts');
    expect(session).toContain('verifyScannerCapableSession');
    expect(session).toContain('isScannerScopedSession');
    // Davranış testi: lib/auth/session-scope.test.ts
    expect(read('lib/auth/session-scope.test.ts')).toMatch(/scanner/);
  });
});
