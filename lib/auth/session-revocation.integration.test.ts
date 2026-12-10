/**
 * Oturum kesme zamanı veritabanı oturum saat diliminden bağımsız olmalı
 * (gerçek yerel PostgreSQL). Kolon saat dilimsiz TIMESTAMP(3); Prisma UTC okur.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { revokeAllSessionsForUserId } from '@/lib/auth/session-revocation';

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

suite('tüm oturumları kapatma — saat dilimi (gerçek PostgreSQL)', () => {
  let db: PrismaClient;
  let userId: string;
  const tag = `tz${Date.now()}`;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    db = new PrismaClient({ datasourceUrl: url });
    const u = await db.user.create({
      data: { firebaseUid: tag, email: `${tag}@example.test`, displayName: 'TZ' },
      select: { id: true }
    });
    userId = u.id;
  });

  afterAll(async () => {
    await db?.user.deleteMany({ where: { firebaseUid: tag } });
    await db?.$disconnect();
  });

  for (const zone of ['Europe/Istanbul', 'America/Los_Angeles', 'UTC']) {
    it(`oturum saat dilimi ${zone} iken kesme tam olarak verilen an olur`, async () => {
      await db.user.update({ where: { id: userId }, data: { sessionsValidAfter: null } });
      const at = new Date('2026-12-10T17:38:53.807Z');
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL timezone = '${zone}'`);
        await revokeAllSessionsForUserId(userId, at, tx);
      });
      const row = await db.user.findUnique({ where: { id: userId }, select: { sessionsValidAfter: true } });
      expect(row?.sessionsValidAfter?.toISOString()).toBe(at.toISOString());
    });
  }

  it('daha geç bir kesme geri alınmaz', async () => {
    const later = new Date('2026-12-10T18:00:00.000Z');
    await db.user.update({ where: { id: userId }, data: { sessionsValidAfter: later } });
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL timezone = 'Europe/Istanbul'`);
      await revokeAllSessionsForUserId(userId, new Date('2026-12-10T17:00:00.000Z'), tx);
    });
    const row = await db.user.findUnique({ where: { id: userId }, select: { sessionsValidAfter: true } });
    expect(row?.sessionsValidAfter?.toISOString()).toBe(later.toISOString());
  });
});
