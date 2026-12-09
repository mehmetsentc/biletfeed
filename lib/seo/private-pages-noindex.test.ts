import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * GÖREV 08 — Regresyon koruması: kişisel / gizli belirteçli sayfalar (bilet kodu, davetiye,
 * devir, hesap, ödeme, giriş) arama motorlarında indekslenmemeli. createPageMetadata
 * varsayılanı index:true olduğu için sayfa düzeyi metadata, layout'taki noindex'i ezer.
 */
const ROOT = path.resolve(__dirname, '../..');

const NOINDEX_LAYOUTS = [
  'app/(auth)/layout.tsx',
  'app/(print)/layout.tsx',
  'app/(site)/bilet/layout.tsx',
  'app/(site)/davetiye/layout.tsx'
];

const PRIVATE_TREES = [
  'app/(site)/(account)',
  'app/(site)/bilet',
  'app/(site)/davetiye',
  'app/(site)/odeme',
  'app/(site)/etkinlik/[slug]/bilet',
  'app/(auth)',
  'app/(print)'
];

function pages(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!existsSync(abs)) return [];
  const out: string[] = [];
  for (const name of readdirSync(abs)) {
    const p = path.join(abs, name);
    if (statSync(p).isDirectory()) out.push(...pages(path.join(dir, name)));
    else if (name === 'page.tsx') out.push(path.join(dir, name));
  }
  return out;
}

describe('özel sayfalar noindex', () => {
  it.each(NOINDEX_LAYOUTS)('%s noindex metadata içerir', (file) => {
    const src = readFileSync(path.join(ROOT, file), 'utf8');
    expect(src).toMatch(/robots:\s*\{\s*index:\s*false/);
  });

  it('özel ağaçlardaki sayfa metadata\'sı index:true ile layout\'u ezmez', () => {
    const offenders: string[] = [];
    for (const tree of PRIVATE_TREES) {
      for (const file of pages(tree)) {
        const src = readFileSync(path.join(ROOT, file), 'utf8');
        if (src.includes('createPageMetadata(') && !/noIndex:\s*true/.test(src)) offenders.push(file);
        if (/index:\s*true/.test(src)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
