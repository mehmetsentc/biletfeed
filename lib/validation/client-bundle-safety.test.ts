import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// İstemci bileşenlerinin import ettiği doğrulama modülleri Prisma'ya
// bağlanmamalı. Prisma modülü yüklenirse bu mock hata fırlatır.
vi.mock('@/lib/db/prisma', () => {
  throw new Error('lib/db/prisma istemci doğrulama modülünden yüklendi');
});

describe('istemci doğrulama modülleri Prisma içermez', () => {
  it('checkout-billing Prisma olmadan yüklenir', async () => {
    const mod = await import('./checkout-billing');
    expect(mod.checkoutBillingSchema).toBeDefined();
  });

  it('tax-number Prisma olmadan yüklenir ve VKN/TCKN uzunluğunu kontrol eder', async () => {
    const { validateTaxNumber } = await import('./tax-number');
    expect(validateTaxNumber('1234567890')).toBe(true);
    expect(validateTaxNumber('12345678901')).toBe(true);
    expect(validateTaxNumber('123')).toBe(false);
  });

  it('destek konuları Prisma olmadan yüklenir', async () => {
    const { SUPPORT_SUBJECTS } = await import('@/lib/support/subjects');
    expect(Object.keys(SUPPORT_SUBJECTS)).toEqual(['refund', 'other']);
  });
});

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : listSourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("'use client' dosyaları sunucu servislerini değer olarak import etmez", () => {
  it('lib/services ve lib/db importları yalnızca import type olabilir', () => {
    const offenders: string[] = [];
    for (const root of ['app', 'components']) {
      for (const file of listSourceFiles(root)) {
        const src = readFileSync(file, 'utf8');
        if (!/^\s*['"]use client['"]/.test(src)) continue;
        const valueImports = src.match(/import\s+(?!type\b)[^;]*?from\s+'@\/lib\/(services|db)\/[^']+'/g);
        if (valueImports) offenders.push(`${file}: ${valueImports.join(' | ')}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
