import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db/prisma', () => ({ prisma: {}, ensureDbConnection: vi.fn() }));
vi.mock('@/lib/ai/client', () => ({ aiChat: vi.fn() }));
vi.mock('@/lib/services/feed-editorial', () => ({ processEditorialQueueItem: vi.fn() }));

import { validateScheduleTime } from './feed-editorial-actions';

describe('validateScheduleTime', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  it('geçmiş veya 1 dakikadan yakın zamanı reddeder', () => {
    expect(validateScheduleTime(new Date('2026-12-08T11:00:00Z'), now)).toMatch(/ileri/);
    expect(validateScheduleTime(new Date('2026-12-08T12:00:30Z'), now)).toMatch(/ileri/);
  });
  it('geçerli ileri zamanı kabul eder', () => {
    expect(validateScheduleTime(new Date('2026-12-09T18:00:00Z'), now)).toBeNull();
  });
  it('çok uzak geleceği ve geçersiz tarihi reddeder', () => {
    expect(validateScheduleTime(new Date('2028-01-01T00:00:00Z'), now)).toMatch(/gün/);
    expect(validateScheduleTime(new Date('invalid'), now)).toMatch(/Geçersiz/);
  });
});
