import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertSafeBootstrapTarget, planBootstrap } from '@/lib/db/bootstrap-plan';

describe('planBootstrap', () => {
  it('boş veritabanında baseline + deploy', () => {
    expect(planBootstrap({ userTableCount: 0, hasMigrationsTable: false, migrationRowCount: 0 }).action).toBe(
      'baseline-then-deploy'
    );
  });

  it('migration geçmişi olan veritabanında (production yolu) yalnız deploy; baseline DDL yok', () => {
    expect(planBootstrap({ userTableCount: 80, hasMigrationsTable: true, migrationRowCount: 40 }).action).toBe(
      'deploy-only'
    );
  });

  it('tablolar var, geçmiş yok → reddeder', () => {
    expect(planBootstrap({ userTableCount: 12, hasMigrationsTable: false, migrationRowCount: 0 }).action).toBe(
      'refuse'
    );
  });

  it('yarım kalmış kurulum (boş geçmiş, tablo yok) → reddeder', () => {
    expect(planBootstrap({ userTableCount: 0, hasMigrationsTable: true, migrationRowCount: 0 }).action).toBe(
      'refuse'
    );
  });
});

describe('assertSafeBootstrapTarget', () => {
  it('production ortamını reddeder', () => {
    expect(() =>
      assertSafeBootstrapTarget({ targetUrl: 'postgresql://x@h/db', appDatabaseUrl: undefined, vercelEnv: 'production' })
    ).toThrow(/Production/);
  });

  it('uygulama veritabanıyla aynı hedefi (pooler farkı dahil) reddeder', () => {
    expect(() =>
      assertSafeBootstrapTarget({
        targetUrl: 'postgresql://u@ep-abc.eu-central-1.aws.neon.tech/neondb',
        appDatabaseUrl: 'postgresql://u@ep-abc-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require',
        vercelEnv: undefined
      })
    ).toThrow(/aynı veritabanını/);
  });

  it('farklı hedefi kabul eder', () => {
    expect(
      assertSafeBootstrapTarget({
        targetUrl: 'postgresql://postgres@localhost:55433/yeni',
        appDatabaseUrl: 'postgresql://u@ep-abc.neon.tech/neondb',
        vercelEnv: 'development'
      })
    ).toContain('localhost');
  });
});

describe('prisma/bootstrap/00-baseline.sql', () => {
  const sql = readFileSync(path.join(process.cwd(), 'prisma/bootstrap/00-baseline.sql'), 'utf8');

  it('yıkıcı ifade içermez ve tek transaction', () => {
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|TRUNCATE|UPDATE)\b/im);
    expect(sql).not.toMatch(/INSERT\s+INTO\s+"?_prisma_migrations/i);
    expect(sql.trim().split('\n').filter((l) => !l.startsWith('--'))[0]).toBe('BEGIN;');
    expect(sql.trim().endsWith('COMMIT;')).toBe(true);
  });

  it('migration dizininde değildir (production migrate deploy görmez)', () => {
    const migrations = readdirSync(path.join(process.cwd(), 'prisma/migrations'));
    expect(migrations.some((m) => /bootstrap|baseline/i.test(m))).toBe(false);
  });
});
