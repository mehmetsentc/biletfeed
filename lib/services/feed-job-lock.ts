/**
 * Feed işleri için kiralık kilit (lease) — `platform_settings` üzerinde,
 * migration gerektirmez. Aynı anda iki cron/admin tetiklemesi aynı hattı
 * çalıştıramaz; süresi dolan kilit (çöken iş) bir sonraki çalıştırmada devralınır.
 * Kilit yazımı $executeRaw ile yapılır: Preview salt okunur korumasına tabidir.
 */
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';

export type FeedLease = { key: string; token: string };

export async function acquireFeedLease(name: string, ttlMs: number): Promise<FeedLease | null> {
  const key = `feed_lock:${name}`;
  const token = randomUUID();
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const value = JSON.stringify({ token, expiresAt, startedAt: new Date().toISOString() });
  const count = await prisma.$executeRaw`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES (${key}, ${value}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    WHERE (platform_settings.value::jsonb->>'expiresAt')::timestamptz < now()`;
  return count === 1 ? { key, token } : null;
}

export async function releaseFeedLease(lease: FeedLease): Promise<void> {
  await prisma.$executeRaw`
    DELETE FROM platform_settings
     WHERE key = ${lease.key} AND value::jsonb->>'token' = ${lease.token}`.catch(() => undefined);
}
