import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { createReadinessCheck } from '@/lib/health/readiness';
import { getDeploymentEnv } from '@/lib/runtime/deployment-env';
import { rateLimitOrNull } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

// Instance başına tek kontrol nesnesi: 10 sn önbellek + single-flight + 2 sn zaman aşımı.
const checkReadiness = createReadinessCheck(() => prisma.$queryRaw`SELECT 1`);

/**
 * Readiness: veritabanı bağlantısı dahil istek karşılamaya hazır mı?
 * 200 = hazır, 503 = hazır değil. Yanıtta yalnızca durum ve ortam adı bulunur
 * (production | preview | development); adres, hata mesajı, şema yoktur.
 */
export async function GET(request: NextRequest) {
  const limited = rateLimitOrNull(request, 'health-ready', 60, 60_000);
  if (limited) return limited;

  const result = await checkReadiness();
  return NextResponse.json(
    {
      status: result.ready ? 'ready' : 'not_ready',
      checks: { database: result.database },
      environment: getDeploymentEnv()
    },
    { status: result.ready ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
