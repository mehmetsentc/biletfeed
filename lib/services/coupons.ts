import { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';

export type CouponDiscount = {
  couponId: string;
  code: string;
  discount: number;
  type: 'percent' | 'fixed';
};

const couponEventSelect = {
  id: true,
  title: true,
  startDate: true
} as const;

/** Etkinliğe özel kupon varsa onu kullan; yoksa tüm etkinliklere açık kupon. */
export function pickCouponForEvent<T extends { eventId: string | null }>(
  coupons: T[],
  eventId: string
): T | undefined {
  return (
    coupons.find((coupon) => coupon.eventId === eventId) ??
    coupons.find((coupon) => coupon.eventId === null)
  );
}

export async function listOrganizerCouponEventOptions(organizerId: string) {
  await ensureDbConnection();
  return prisma.event.findMany({
    where: {
      organizerId,
      deletedAt: null,
      status: { in: ['draft', 'published'] }
    },
    select: { id: true, title: true, startDate: true, status: true },
    orderBy: { startDate: 'asc' }
  });
}

export async function validateCoupon(params: {
  code: string;
  eventId: string;
  organizerId: string;
  subtotal: number;
}): Promise<CouponDiscount> {
  await ensureDbConnection();
  const code = params.code.trim().toUpperCase();
  if (!code) throw new Error('Kupon kodu gerekli');

  const now = new Date();
  const matches = await prisma.coupon.findMany({
    where: {
      code,
      active: true,
      deletedAt: null,
      validFrom: { lte: now },
      validUntil: { gte: now },
      organizerId: params.organizerId,
      OR: [{ eventId: params.eventId }, { eventId: null }]
    }
  });
  const coupon = pickCouponForEvent(matches, params.eventId);

  if (!coupon) throw new Error('Geçersiz veya süresi dolmuş kupon');
  if (coupon.maxUses != null && coupon.usedCount >= coupon.maxUses) {
    throw new Error('Kupon kullanım limitine ulaşıldı');
  }
  if (coupon.minOrder != null && params.subtotal < coupon.minOrder) {
    throw new Error(`Minimum sipariş tutarı: ${coupon.minOrder} ₺`);
  }

  let discount = 0;
  if (coupon.type === 'percent') {
    discount = Math.round(params.subtotal * (coupon.value / 100) * 100) / 100;
  } else {
    discount = Math.min(coupon.value, params.subtotal);
  }

  if (discount <= 0) throw new Error('Kupon indirimi uygulanamadı');

  return {
    couponId: coupon.id,
    code: coupon.code,
    discount,
    type: coupon.type as 'percent' | 'fixed'
  };
}

// ── Kupon kullanım rezervasyonu (R10) ─────────────────────────────
//
// validateCoupon yalnızca ön kontroldür (okuma). Gerçek limit, sipariş
// oluşturulduğu işlemde koşullu artışla uygulanır:
//   UPDATE coupons SET used_count = used_count + 1
//   WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)
// ve sipariş başına tek coupon_redemptions satırı (order_id UNIQUE) yazılır.
// Ödeme callback'i sayacı ARTIRMAZ; yalnızca reserved → confirmed geçişi yapar
// (yinelenen callback 0 satır günceller). Başarısız ödeme / süre dolumu
// reserved → released geçişiyle sayacı tam bir kez azaltır. `after()` yok:
// tüm kupon yazmaları siparişle aynı işlemdedir.
//
// Geç ödeme (bırakılmış kullanım, sipariş iptal edilmişti): kullanım yeniden
// koşullu ayrılır; limit dolmuşsa müşteri indirimli fiyatı zaten ödediği için
// kullanım yine sayılır ve over_limit=true ile inceleme için işaretlenir.

type CouponTx = Prisma.TransactionClient;

export class CouponLimitError extends Error {
  constructor() {
    super('Kupon kullanım limitine ulaşıldı');
    this.name = 'CouponLimitError';
  }
}

async function incrementIfAvailable(tx: CouponTx, couponId: string): Promise<boolean> {
  const updated = await tx.$executeRaw`
    UPDATE coupons
    SET used_count = used_count + 1
    WHERE id = ${couponId}::uuid
      AND (max_uses IS NULL OR used_count < max_uses)
  `;
  return updated === 1;
}

/**
 * Sipariş oluşturma işleminde kupon kullanımını atomik ayırır. Limit doluysa
 * CouponLimitError (işlem geri alınır, sipariş oluşmaz). `confirmed` → ücretsiz
 * sipariş (ödeme yok, kullanım anında kesinleşir).
 */
export async function reserveCouponUseInTx(
  tx: CouponTx,
  params: { couponId: string; orderId: string; status?: 'reserved' | 'confirmed' }
): Promise<void> {
  if (!(await incrementIfAvailable(tx, params.couponId))) {
    throw new CouponLimitError();
  }
  const status = params.status ?? 'reserved';
  await tx.couponRedemption.create({
    data: {
      couponId: params.couponId,
      orderId: params.orderId,
      status,
      confirmedAt: status === 'confirmed' ? new Date() : null
    }
  });
}

export type CouponConfirmResult = 'none' | 'confirmed' | 'already_confirmed' | 'reacquired' | 'over_limit';

/**
 * Ödeme tamamlanırken (sipariş satırı kilitliyken) çağrılır. Sayaç yalnızca
 * bırakılmış bir kullanım yeniden alınırken veya rezervasyonu olmayan eski
 * (bu sürüm öncesi oluşturulmuş) bekleyen sipariş için artar.
 */
export async function confirmCouponUseInTx(
  tx: CouponTx,
  order: { id: string; couponCode: string | null; eventId: string; organizerId: string }
): Promise<CouponConfirmResult> {
  const redemption = await tx.couponRedemption.findUnique({ where: { orderId: order.id } });

  if (!redemption) {
    if (!order.couponCode) return 'none';
    // Eski bekleyen sipariş (rezervasyonsuz): eski davranıştaki kupon seçimi
    const candidates = await tx.coupon.findMany({
      where: {
        code: order.couponCode.trim().toUpperCase(),
        deletedAt: null,
        organizerId: order.organizerId,
        OR: [{ eventId: order.eventId }, { eventId: null }]
      },
      select: { id: true, eventId: true }
    });
    const coupon = pickCouponForEvent(candidates, order.eventId);
    if (!coupon) return 'none';
    const ok = await incrementIfAvailable(tx, coupon.id);
    if (!ok) {
      await tx.$executeRaw`UPDATE coupons SET used_count = used_count + 1 WHERE id = ${coupon.id}::uuid`;
    }
    await tx.couponRedemption.create({
      data: { couponId: coupon.id, orderId: order.id, status: 'confirmed', confirmedAt: new Date(), overLimit: !ok }
    });
    return ok ? 'reacquired' : 'over_limit';
  }

  if (redemption.status === 'confirmed') return 'already_confirmed';

  if (redemption.status === 'reserved') {
    const claimed = await tx.couponRedemption.updateMany({
      where: { id: redemption.id, status: 'reserved' },
      data: { status: 'confirmed', confirmedAt: new Date() }
    });
    return claimed.count === 1 ? 'confirmed' : 'already_confirmed';
  }

  // released → geç ödeme: kullanımı yeniden al
  const claimed = await tx.couponRedemption.updateMany({
    where: { id: redemption.id, status: 'released' },
    data: { status: 'confirmed', confirmedAt: new Date() }
  });
  if (claimed.count !== 1) return 'already_confirmed';
  if (await incrementIfAvailable(tx, redemption.couponId)) return 'reacquired';
  await tx.$executeRaw`UPDATE coupons SET used_count = used_count + 1 WHERE id = ${redemption.couponId}::uuid`;
  await tx.couponRedemption.update({ where: { id: redemption.id }, data: { overLimit: true } });
  return 'over_limit';
}

/** Siparişlerin ayrılmış (henüz kesinleşmemiş) kupon kullanımlarını tam bir kez bırakır */
export async function releaseCouponUsesInTx(
  tx: CouponTx,
  orderIds: string[],
  reason: string
): Promise<number> {
  if (orderIds.length === 0) return 0;
  const rows = await tx.couponRedemption.findMany({
    where: { orderId: { in: orderIds }, status: 'reserved' }
  });
  let released = 0;
  for (const row of rows) {
    const claimed = await tx.couponRedemption.updateMany({
      where: { id: row.id, status: 'reserved' },
      data: { status: 'released', releasedAt: new Date(), releaseReason: reason.slice(0, 100) }
    });
    if (claimed.count !== 1) continue;
    await tx.$executeRaw`
      UPDATE coupons SET used_count = used_count - 1
      WHERE id = ${row.couponId}::uuid AND used_count > 0
    `;
    released += 1;
  }
  return released;
}

export async function listOrganizerCoupons(organizerId: string, eventId?: string) {
  await ensureDbConnection();
  return prisma.coupon.findMany({
    where: {
      organizerId,
      deletedAt: null,
      ...(eventId ? { OR: [{ eventId }, { eventId: null }] } : {})
    },
    include: { event: { select: couponEventSelect } },
    orderBy: { createdAt: 'desc' }
  });
}

export async function getCouponLabelMap(
  organizerId: string,
  eventId?: string
): Promise<Map<string, string>> {
  await ensureDbConnection();
  const coupons = await prisma.coupon.findMany({
    where: {
      organizerId,
      deletedAt: null,
      ...(eventId ? { OR: [{ eventId }, { eventId: null }] } : {})
    },
    select: { code: true, assignedLabel: true }
  });
  const map = new Map<string, string>();
  for (const coupon of coupons) {
    if (coupon.assignedLabel) {
      map.set(coupon.code.toUpperCase(), coupon.assignedLabel);
    }
  }
  return map;
}

export async function createOrganizerCoupon(params: {
  organizerId: string;
  code: string;
  assignedLabel?: string;
  eventId?: string;
  type: 'percent' | 'fixed';
  value: number;
  maxUses: number;
  minOrder?: number;
  validFrom: Date;
  validUntil: Date;
}) {
  await ensureDbConnection();
  const code = params.code.trim().toUpperCase();
  const assignedLabel = params.assignedLabel?.trim() || null;

  if (params.type === 'percent' && (params.value <= 0 || params.value > 100)) {
    throw new Error('Yüzde indirim 1–100 arasında olmalı');
  }
  if (params.type === 'fixed' && params.value <= 0) {
    throw new Error('Sabit indirim pozitif olmalı');
  }

  if (params.eventId) {
    const event = await prisma.event.findFirst({
      where: { id: params.eventId, organizerId: params.organizerId, deletedAt: null }
    });
    if (!event) throw new Error('Etkinlik bulunamadı');
  }

  try {
    return await prisma.coupon.create({
      data: {
        code,
        assignedLabel,
        organizerId: params.organizerId,
        eventId: params.eventId ?? null,
        type: params.type,
        value: params.value,
        maxUses: params.maxUses,
        minOrder: params.minOrder ?? null,
        validFrom: params.validFrom,
        validUntil: params.validUntil
      },
      include: { event: { select: couponEventSelect } }
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw new Error('Bu kod bu etkinlik için zaten tanımlı');
    }
    throw err;
  }
}

export async function deactivateCoupon(couponId: string, organizerId: string): Promise<void> {
  await ensureDbConnection();
  const coupon = await prisma.coupon.findFirst({
    where: { id: couponId, organizerId, deletedAt: null }
  });
  if (!coupon) throw new Error('Kupon bulunamadı');
  await prisma.coupon.update({
    where: { id: couponId },
    data: { active: false }
  });
}
