import { describe, expect, it } from 'vitest';
import { eventStatusLabel, eventStatusTone } from './status';

const future = new Date(Date.now() + 86_400_000);
const past = new Date(Date.now() - 86_400_000);

describe('eventStatusTone', () => {
  it('etiketle tutarlı ton', () => {
    expect([eventStatusLabel('published', future), eventStatusTone('published', future)]).toEqual(['Yayında', 'success']);
    expect([eventStatusLabel('pending', future), eventStatusTone('pending', future)]).toEqual(['Onay Bekliyor', 'warning']);
    expect([eventStatusLabel('draft', future), eventStatusTone('draft', future)]).toEqual(['Taslak', 'secondary']);
    expect([eventStatusLabel('cancelled', past), eventStatusTone('cancelled', past)]).toEqual(['İptal', 'destructive']);
    expect([eventStatusLabel('published', past), eventStatusTone('published', past)]).toEqual(['Eski Etkinlik', 'soldOut']);
  });
});
