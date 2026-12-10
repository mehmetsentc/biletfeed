import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Admin ve organizatör finans ekranları aynı hakediş terimini kullanır;
// "Ödemeye uygun" kesinleşmiş borç izlenimi verdiği için kullanılmaz.
const FILES = [
  'app/organizator-panel/(terminal)/finans/page.tsx',
  'app/admin/muhasebe/page.tsx',
  'lib/accounting/payout-review.ts'
];

describe('hakediş terminolojisi', () => {
  it.each(FILES)('%s "Ödeme incelemesine uygun" kullanır', (file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).toContain('Ödeme incelemesine uygun');
    expect(src).not.toMatch(/Ödemeye uygun|Ödemeye hazır/);
  });
});
