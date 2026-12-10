/**
 * Boş veritabanı bootstrap kararı (saf fonksiyon — betik ve testler kullanır).
 *
 * A) Mevcut veritabanı (production dahil): _prisma_migrations var → yalnız
 *    normal `prisma migrate deploy` (production build'iyle aynı yol). Baseline
 *    SQL ÇALIŞMAZ, gereksiz DDL yok.
 * B) Tamamen boş veritabanı: baseline (migration öncesi şema + boş
 *    _prisma_migrations) tek transaction'da, ardından `migrate deploy`.
 * Tablo var ama _prisma_migrations yok: bilinmeyen durum → REDDET (veri kaybı
 * veya geçmiş bozulması riski; elle inceleme gerekir).
 */
export type BootstrapState = {
  /** public şemasındaki tablo sayısı (_prisma_migrations hariç) */
  userTableCount: number;
  hasMigrationsTable: boolean;
  /** _prisma_migrations satır sayısı (tablo yoksa 0) */
  migrationRowCount: number;
};

export type BootstrapPlan =
  | { action: 'baseline-then-deploy'; reason: string }
  | { action: 'deploy-only'; reason: string }
  | { action: 'refuse'; reason: string };

export function planBootstrap(state: BootstrapState): BootstrapPlan {
  const { userTableCount, hasMigrationsTable, migrationRowCount } = state;

  if (hasMigrationsTable) {
    if (userTableCount === 0 && migrationRowCount === 0) {
      return {
        action: 'refuse',
        reason:
          'Boş _prisma_migrations tablosu var ama hiç tablo yok (yarım kalmış kurulum?). ' +
          'Veritabanını silip yeniden oluşturun; betik bunu kendisi yapmaz.'
      };
    }
    return {
      action: 'deploy-only',
      reason: 'Migration geçmişi mevcut: yalnız bekleyen migration\'lar uygulanır (production yolu).'
    };
  }

  if (userTableCount === 0) {
    return {
      action: 'baseline-then-deploy',
      reason: 'Veritabanı boş: temel şema + boş migration geçmişi, ardından tüm migration\'lar.'
    };
  }

  return {
    action: 'refuse',
    reason:
      `${userTableCount} tablo var ama _prisma_migrations yok. Bilinmeyen şema üzerine ` +
      'baseline uygulanmaz (veri kaybı / geçmiş bozulması riski).'
  };
}

/** Hedef URL'nin uygulama veritabanıyla aynı olmasını ve production ortamını reddeder. */
export function assertSafeBootstrapTarget(params: {
  targetUrl: string | undefined;
  appDatabaseUrl: string | undefined;
  vercelEnv: string | undefined;
}): string {
  const { targetUrl, appDatabaseUrl, vercelEnv } = params;
  if (!targetUrl) throw new Error('BOOTSTRAP_DATABASE_URL tanımlı değil.');
  if (vercelEnv === 'production') {
    throw new Error('Production ortamında bootstrap çalıştırılmaz.');
  }
  if (appDatabaseUrl && sameDatabase(targetUrl, appDatabaseUrl)) {
    throw new Error(
      'BOOTSTRAP_DATABASE_URL uygulamanın DATABASE_URL değeriyle aynı veritabanını gösteriyor; reddedildi.'
    );
  }
  return targetUrl;
}

function sameDatabase(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    const host = (h: string) => h.replace('-pooler', '').toLowerCase();
    return host(x.hostname) === host(y.hostname) && x.pathname === y.pathname;
  } catch {
    return a === b;
  }
}
