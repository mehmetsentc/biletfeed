/**
 * Boş PostgreSQL veritabanını migration geçmişiyle birlikte kurar (felaket
 * kurtarma / yeni ortam). Production güncellemesi için KULLANILMAZ — orada
 * yalnız scripts/migrate-deploy.ts (prisma migrate deploy) çalışır.
 *
 *   BOOTSTRAP_DATABASE_URL=postgresql://... npx tsx scripts/db/bootstrap-empty-database.ts --dry-run
 *   BOOTSTRAP_DATABASE_URL=postgresql://... npx tsx scripts/db/bootstrap-empty-database.ts --confirm
 *
 * Tekrar çalıştırılabilir: ikinci koşuda migration geçmişi bulunur, yalnız
 * bekleyen migration'lar uygulanır (yoksa hiçbir DDL çalışmaz).
 * Ayrıntı: docs/ops/database-bootstrap.md
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { assertSafeBootstrapTarget, planBootstrap } from '../../lib/db/bootstrap-plan';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const confirmed = args.has('--confirm');

async function readState(url: string) {
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const [{ count }] = await db.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    const [{ exists }] = await db.$queryRaw<{ exists: boolean }[]>`
      SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists`;
    let rows = 0;
    if (exists) {
      const [{ n }] = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "_prisma_migrations"`;
      rows = Number(n);
    }
    return { userTableCount: Number(count), hasMigrationsTable: exists, migrationRowCount: rows };
  } finally {
    await db.$disconnect();
  }
}

function prisma(cmd: string[], url: string) {
  execFileSync('npx', ['prisma', ...cmd], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }
  });
}

async function main() {
  const url = assertSafeBootstrapTarget({
    targetUrl: process.env.BOOTSTRAP_DATABASE_URL,
    appDatabaseUrl: process.env.DATABASE_URL,
    vercelEnv: process.env.VERCEL_ENV
  });
  const state = await readState(url);
  const plan = planBootstrap(state);
  console.log('[bootstrap] durum:', JSON.stringify(state));
  console.log(`[bootstrap] karar: ${plan.action} — ${plan.reason}`);

  if (plan.action === 'refuse') process.exit(2);
  if (dryRun) return;
  if (!confirmed) {
    console.error('[bootstrap] Uygulamak için --confirm verin (önce --dry-run önerilir).');
    process.exit(1);
  }

  if (plan.action === 'baseline-then-deploy') {
    const file = path.join(process.cwd(), 'prisma/bootstrap/00-baseline.sql');
    prisma(['db', 'execute', '--url', url, '--file', file], url);
  }
  prisma(['migrate', 'deploy'], url);
  console.log('[bootstrap] tamam');
}

main().catch((e) => {
  console.error('[bootstrap] HATA:', e instanceof Error ? e.message : e);
  process.exit(1);
});
