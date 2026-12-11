import { Prisma } from '@prisma/client';

/**
 * PostgreSQL tekillik ihlali (23505) mi? Prisma `create` → P2002;
 * `$queryRaw`/`$executeRaw` → P2010 (meta.code = 23505).
 * Kısmi tekil indeksler (migration 20261212000200) de 23505 üretir.
 */
export function isUniqueViolation(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return true;
    if (err.code === 'P2010') {
      const meta = (err.meta ?? {}) as Record<string, unknown>;
      return meta.code === '23505' || /23505/.test(JSON.stringify(meta));
    }
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b23505\b|duplicate key value violates unique constraint/i.test(msg);
}
