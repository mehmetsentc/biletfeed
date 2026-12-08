import { describe, expect, it } from 'vitest';
import { classifyEventTiming, isListable, notEndedWhere } from './event-timing';

const now = new Date('2026-12-08T12:00:00+03:00');
const d = (s: string) => new Date(`${s}+03:00`);

describe('classifyEventTiming', () => {
  it('yaklaşan tek günlük konser', () => {
    expect(classifyEventTiming(d('2026-12-20T20:00:00'), d('2026-12-20T22:30:00'), now)).toEqual({ phase: 'upcoming', shape: 'single', days: 1 });
  });

  it('devam eden uzun sergi listelenir', () => {
    const t = classifyEventTiming(d('2025-12-11T18:00:00'), d('2026-12-13T18:00:00'), now);
    expect(t.phase).toBe('ongoing');
    expect(t.shape).toBe('long_running');
    expect(isListable(d('2025-12-11T18:00:00'), d('2026-12-13T18:00:00'), now)).toBe(true);
  });

  it('çok günlü festival (3 gün)', () => {
    const t = classifyEventTiming(d('2026-12-07T12:00:00'), d('2026-12-09T23:00:00'), now);
    expect(t).toEqual({ phase: 'ongoing', shape: 'multi_day', days: 3 });
  });

  it('bitmiş etkinlik gösterilmez', () => {
    expect(classifyEventTiming(d('2026-12-01T20:00:00'), d('2026-12-01T22:00:00'), now).phase).toBe('ended');
    expect(isListable(d('2026-12-01T20:00:00'), d('2026-12-01T22:00:00'), now)).toBe(false);
  });

  it('gece yarısını aşan gösteri İstanbul gününe göre tek gün değil', () => {
    expect(classifyEventTiming(d('2026-12-20T23:00:00'), d('2026-12-21T01:00:00'), now).days).toBe(2);
  });

  it('bitişi yok/başlangıçtan önce → başlangıç esas alınır (süre uydurulmaz)', () => {
    expect(classifyEventTiming(d('2026-12-20T20:00:00'), null, now)).toEqual({ phase: 'upcoming', shape: 'single', days: 1 });
    expect(classifyEventTiming(d('2026-12-05T20:00:00'), d('2026-12-01T20:00:00'), now).phase).toBe('ended');
  });

  it('notEndedWhere bitiş veya başlangıç ≥ şimdi', () => {
    expect(notEndedWhere(now)).toEqual({ OR: [{ endDate: { gte: now } }, { startDate: { gte: now } }] });
  });
});
