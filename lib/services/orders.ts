import { after } from 'next/server';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { enqueueSaleAccounting } from '@/lib/accounting/jobs';
import {
  buildTicketQrPayload,
  generateTicketCode,
  generateValidationToken,
  newTicketId
} from '@/lib/tickets/sign';
import {
  getAppBaseUrl,
  getPaymentProviderName,
  PENDING_ORDER_TTL_MINUTES
} from '@/lib/payments/config';
import { startPaymentCheckout } from '@/lib/payments/process';
import { assertPaidCheckoutEnabled } from '@/lib/payments/sales-lock';
import { assertPaidCheckoutAllowed } from '@/lib/services/paid-checkout-guard';
import { assertCheckoutProviderReady } from '@/lib/payments/checkout-provider-guard';
import { checkoutBasketKey } from '@/lib/payments/checkout-basket';
import { createPaymentAccessToken } from '@/lib/payments/payment-access-token';
// Muhasebe/pdfkit — checkout serverless bundle'ına girmesin (Vercel ENOENT)
// Email modülleri dynamic import — statik importlar webpack'i client bundle'a
// fs/Node.js built-in çekebileceğinden, runtime'da yüklenir
import {
  validateCoupon,
  reserveCouponUseInTx,
  confirmCouponUseInTx,
  releaseCouponUsesInTx
} from '@/lib/services/coupons';
import { notifyTicketPurchase } from '@/lib/services/notifications';
import { findOrCreateCheckoutGuestUser } from '@/lib/services/guest-user';
import {
  EMPTY_ORDER_BILLING_SNAPSHOT,
  normalizeBillingInput,
  sameOrderBillingSnapshot,
  upsertUserBillingProfile,
  type OrderBillingSnapshot
} from '@/lib/services/user-billing';
import {
  calculateOrderCommission,
  resolveOrganizerCommissionRate
} from '@/lib/services/commission';
import type { UserBillingInput } from '@/lib/services/user-billing';
import type { PaymentProviderName } from '@/lib/payments/types';
import { parseSectionSeatUnitId } from '@/lib/tickets/seat-packages';
import { isComboTicketName, filterAvailableCheckoutTicketTypes, isSalesClosedTicketType } from '@/lib/tickets/purchase-types';
import {
  comboDayAttendeeLabel,
  comboIssueTargets,
  loadSeriesSessionTargets
} from '@/lib/tickets/combo-sessions';
import { effectiveTicketPrice, lineSubtotalForQuantity } from '@/lib/services/event-sale-discount';
import type { CheckoutTicketType } from '@/lib/tickets/purchase-types';
import {
  asSeatPlan,
  assertSeatAvailableForEvent,
  requiresSeatAssignment
} from '@/lib/tickets/seat-inventory';
import { FulfillmentError } from '@/lib/payments/fulfillment-errors';
import {
  confirmStockHoldInTx,
  releaseStockHoldsForOrdersInTx,
  reserveStockForOrderItemsInTx,
  takeFreeStockInTx
} from '@/lib/tickets/stock-hold';
import {
  assertSeatFreeInTx,
  createSeatHoldsForOrder,
  parseSeatsProviderRef,
  releaseSeatHoldsForOrders,
  getSoldAndHeldSeatUnitIds
} from '@/lib/tickets/seat-hold';

export interface CheckoutResult {
  orderId: string;
  status: 'pending' | 'paid';
  ticketCount?: number;
  redirectUrl?: string;
  provider: PaymentProviderName;
}

export function pendingExpiresAt(): Date {
  return new Date(Date.now() + PENDING_ORDER_TTL_MINUTES * 60 * 1000);
}

function paymentPageRedirectUrl(
  orderId: string,
  provider: PaymentProviderName
): string {
  const base = getAppBaseUrl();
  const paymentToken = createPaymentAccessToken(orderId);
  if (provider === 'tosla') {
    return `${base}/odeme/kart/${orderId}?pt=${encodeURIComponent(paymentToken)}`;
  }
  if (provider === 'iyzico') {
    return `${base}/odeme/guvenli/${orderId}?pt=${encodeURIComponent(paymentToken)}`;
  }
  return `${base}/odeme/islem/${orderId}`;
}

async function findReusablePendingCheckout(params: {
  userId: string;
  eventId: string;
  total: number;
  lines: CheckoutLineItem[];
  provider: PaymentProviderName;
  /** Yalnız aynı fatura bilgisiyle açılmış bekleyen sipariş yeniden kullanılır. */
  billingSnapshot: OrderBillingSnapshot;
}): Promise<{ id: string } | null> {
  const wantedSeats = params.lines
    .flatMap((line) => line.seatUnitIds ?? [])
    .slice()
    .sort()
    .join(',');
  const wanted = checkoutBasketKey(
    params.total,
    params.lines.map((line) => ({
      ticketTypeId: line.ticketTypeId,
      quantity: line.quantity
    }))
  );

  const existing = await prisma.order.findMany({
    where: {
      userId: params.userId,
      eventId: params.eventId,
      status: 'pending',
      paymentProvider: params.provider,
      deletedAt: null,
      paymentSessionId: { not: null },
      cartGroupId: null,
      expiresAt: { gt: new Date() }
    },
    include: {
      items: true,
      seatHolds: { select: { seatUnitId: true } }
    },
    orderBy: { createdAt: 'desc' },
    take: 8
  });

  const match = existing.find((order) => {
    // Farklı fatura bilgisi (veya snapshot'sız legacy sipariş) → yeni sipariş açılır;
    // aksi halde bir alıcının faturası başka bir alıcının verisiyle kesilebilirdi.
    if (!sameOrderBillingSnapshot(order.billingSnapshot, params.billingSnapshot)) return false;
    const held = order.seatHolds
      .map((hold) => hold.seatUnitId)
      .slice()
      .sort()
      .join(',');
    if (held !== wantedSeats) return false;
    const key = checkoutBasketKey(
      order.total,
      order.items.map((item) => ({
        ticketTypeId: item.ticketTypeId,
        quantity: item.quantity
      }))
    );
    return key === wanted;
  });

  return match ? { id: match.id } : null;
}

export async function resolveCheckoutUser(params: {
  firebaseUid?: string;
  attendeeName: string;
  attendeeEmail: string;
}) {
  await ensureDbConnection();

  if (params.firebaseUid) {
    const user = await prisma.user.findFirst({
      where: { firebaseUid: params.firebaseUid, deletedAt: null }
    });
    if (user) return user;
  }

  // Oturumsuz: kayıtlı hesaba ait e-posta reddedilir (hesap sahipliği doğrulanmamış
  // e-postadan kurulmaz; o hesabın fatura profili / siparişleri değiştirilemez).
  return findOrCreateCheckoutGuestUser(params.attendeeName, params.attendeeEmail);
}

/**
 * Checkout fatura bilgisi: doğrulanmış, normalize edilmiş sipariş snapshot'ı döner
 * (sipariş oluşturan transaction içinde `orders.billing_snapshot`'a yazılır).
 * Kullanıcı fatura profili yalnız oturumlu (misafir olmayan) kullanıcıda, formu
 * önceden doldurma önerisi olarak güncellenir; misafir gölge kullanıcının profili
 * yazılmaz. Fatura bilgisi girilmeyen siparişte boş bireysel snapshot yazılır;
 * böylece snapshot'ı NULL olan sipariş yalnız legacy siparişlerdir.
 */
export async function prepareCheckoutBilling(params: {
  user: { id: string; firebaseUid: string };
  firebaseUid?: string;
  billing?: UserBillingInput;
  isPaidCheckout: boolean;
}): Promise<OrderBillingSnapshot> {
  if (params.isPaidCheckout && !params.billing) {
    throw new Error('Ücretli siparişler için fatura bilgileri zorunludur');
  }
  if (!params.billing) return { ...EMPTY_ORDER_BILLING_SNAPSHOT };

  const snapshot = normalizeBillingInput(params.billing);
  const authenticated =
    Boolean(params.firebaseUid) &&
    params.user.firebaseUid === params.firebaseUid &&
    !params.user.firebaseUid.startsWith('guest-');
  if (authenticated) {
    await upsertUserBillingProfile(params.user.id, snapshot);
  }
  return snapshot;
}

export type CheckoutLineItem = {
  ticketTypeId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  /** Kategori biletinde seçilen koltuk unit id’leri */
  seatUnitIds?: string[];
};

async function loadEventForCheckout(eventSlug: string) {
  await ensureDbConnection();
  const event = await prisma.event.findFirst({
    where: { slug: eventSlug, status: 'published', deletedAt: null },
    include: {
      organizer: true,
      venue: { select: { seatPlan: true } },
      ticketTypes: {
        where: { status: 'active', deletedAt: null },
        orderBy: { price: 'asc' }
      }
    }
  });
  if (!event) throw new Error('Etkinlik bulunamadı');

  if (event.listingType === 'external') {
    throw new Error(
      'Bu etkinlik harici bir platformdadır. Bilet için kaynak siteye yönlendirilmelisiniz.'
    );
  }

  let saleCampaignType = 'percent';
  try {
    const campaignRows = await prisma.$queryRaw<
      Array<{ sale_campaign_type: string | null }>
    >`
      SELECT sale_campaign_type FROM events WHERE id = ${event.id}::uuid LIMIT 1
    `;
    saleCampaignType = campaignRows[0]?.sale_campaign_type ?? 'percent';
  } catch {
    /* kolon henüz yoksa percent */
  }

  return {
    ...event,
    saleCampaignType
  };
}

function assertTicketTypeSellable(
  ticketType: {
    name: string;
    type?: string | null;
    invitationOnly?: boolean | null;
    price: number;
    saleStartDate?: Date | null;
  },
  isFree: boolean
): void {
  if (isSalesClosedTicketType(ticketType)) {
    throw new Error(`"${ticketType.name}" satışa kapalıdır (yalnızca davetiye)`);
  }
  if (!isFree && ticketType.price <= 0) {
    throw new Error(`"${ticketType.name}" şu an satışta değil`);
  }
  if (ticketType.saleStartDate && ticketType.saleStartDate.getTime() > Date.now()) {
    throw new Error(`"${ticketType.name}" satışı henüz başlamadı`);
  }
}

/** Sona ermiş etkinliğe bilet satılmaz */
function assertEventOnSale(event: { startDate: Date; endDate: Date | null }): void {
  const end = event.endDate ?? event.startDate;
  if (end.getTime() < Date.now()) {
    throw new Error('Bu etkinlik sona erdi, bilet satışı kapalı');
  }
}

export async function loadCheckoutContext(params: {
  userId: string;
  eventSlug: string;
  quantity: number;
  ticketTypeId?: string;
  ticketTypeIds?: string[];
  seatUnitIds?: string[];
}) {
  await ensureDbConnection();

  const user = await prisma.user.findFirst({
    where: { id: params.userId, deletedAt: null }
  });
  if (!user) throw new Error('Kullanıcı bulunamadı');

  const event = await loadEventForCheckout(params.eventSlug);
  assertEventOnSale(event);

  const multiIds = params.ticketTypeIds?.filter(Boolean) ?? [];
  const seatUnitIds = params.seatUnitIds?.filter(Boolean) ?? [];
  if (multiIds.length > 0) {
    if (multiIds.length > 10) {
      throw new Error('En fazla 10 koltuk seçebilirsiniz');
    }

    // seatUnitIds ile kategori biletleri: aynı ticketType birden fazla olabilir
    if (seatUnitIds.length > 0) {
      if (seatUnitIds.length !== multiIds.length) {
        throw new Error('Koltuk ve bilet eşlemesi uyuşmuyor');
      }
      const uniqueSeats = [...new Set(seatUnitIds.map((s) => s.toUpperCase()))];
      if (uniqueSeats.length !== seatUnitIds.length) {
        throw new Error('Aynı koltuk birden fazla seçilemez');
      }

      const seatPlan = asSeatPlan(event.venue?.seatPlan);
      if (requiresSeatAssignment(seatPlan) && uniqueSeats.length === 0) {
        throw new Error('Bu etkinlik için koltuk seçmelisiniz');
      }

      const soldSeats = await getSoldAndHeldSeatUnitIds(event.id);
      if (requiresSeatAssignment(seatPlan) && seatPlan) {
        for (let i = 0; i < seatUnitIds.length; i++) {
          const tt = event.ticketTypes.find((t) => t.id === multiIds[i]);
          if (!tt) throw new Error('Seçilen koltuklardan biri bulunamadı');
          await assertSeatAvailableForEvent({
            eventId: event.id,
            seatUnitId: seatUnitIds[i]!,
            ticketType: {
              id: tt.id,
              name: tt.name,
              description: tt.description
            },
            seatPlan,
            soldSeatIds: soldSeats
          });
        }
      } else {
        const taken = uniqueSeats.filter((seat) =>
          soldSeats.includes(seat.toUpperCase())
        );
        if (taken.length > 0) {
          throw new Error(
            `Bu koltuk(lar) satılmış: ${taken.join(', ')}. Lütfen başka koltuk seçin.`
          );
        }
      }

      const grouped = new Map<
        string,
        { tt: (typeof event.ticketTypes)[number]; seats: string[]; qty: number }
      >();
      for (let i = 0; i < multiIds.length; i++) {
        const id = multiIds[i]!;
        const seat = seatUnitIds[i]!;
        const tt = event.ticketTypes.find((t) => t.id === id);
        if (!tt) throw new Error('Seçilen koltuklardan biri bulunamadı');
        assertTicketTypeSellable(tt, event.isFree);
        const g = grouped.get(id);
        if (g) {
          g.qty += 1;
          g.seats.push(seat);
        } else {
          grouped.set(id, { tt, seats: [seat], qty: 1 });
        }
      }

      const lines: CheckoutLineItem[] = [];
      for (const g of grouped.values()) {
        if (g.tt.sold + g.tt.held + g.qty > g.tt.capacity) {
          throw new Error(`"${g.tt.name}" için yeterli bilet kalmadı`);
        }
        const charge = lineSubtotalForQuantity(event, g.tt, g.qty);
        const avgUnit =
          g.qty > 0 ? Math.round((charge / g.qty) * 100) / 100 : 0;
        lines.push({
          ticketTypeId: g.tt.id,
          name: g.tt.name,
          unitPrice: avgUnit,
          quantity: g.qty,
          seatUnitIds: g.seats
        });
      }

      const subtotal = [...grouped.values()].reduce(
        (s, g) => s + lineSubtotalForQuantity(event, g.tt, g.qty),
        0
      );
      const commissionRate = await resolveOrganizerCommissionRate(
        event.organizer.commissionRate
      );
      const commission = calculateOrderCommission(subtotal, commissionRate);
      const primary = event.ticketTypes.find((t) => t.id === lines[0]!.ticketTypeId)!;
      const qty = lines.reduce((n, l) => n + l.quantity, 0);

      return {
        user,
        event,
        ticketType: primary,
        lines,
        qty,
        subtotal,
        commission
      };
    }

    const unique = [...new Set(multiIds)];
    if (unique.length !== multiIds.length) {
      throw new Error('Aynı koltuk birden fazla seçilemez');
    }

    // Aynı kategoriden birden fazla → BOGO gruplu
    const byType = new Map<string, (typeof event.ticketTypes)[number]>();
    for (const id of unique) {
      const tt = event.ticketTypes.find((t) => t.id === id);
      if (!tt) throw new Error('Seçilen koltuklardan biri bulunamadı');
      assertTicketTypeSellable(tt, event.isFree);
      if (tt.sold + tt.held + 1 > tt.capacity) {
        throw new Error(`"${tt.name}" koltuğu artık müsait değil`);
      }
      byType.set(id, tt);
    }
    const groupedUnique = new Map<
      string,
      { tt: (typeof event.ticketTypes)[number]; qty: number }
    >();
    for (const id of unique) {
      const tt = byType.get(id)!;
      const g = groupedUnique.get(tt.id);
      if (g) g.qty += 1;
      else groupedUnique.set(tt.id, { tt, qty: 1 });
    }

    const lines: CheckoutLineItem[] = [];
    for (const g of groupedUnique.values()) {
      const charge = lineSubtotalForQuantity(event, g.tt, g.qty);
      const avgUnit =
        g.qty > 0 ? Math.round((charge / g.qty) * 100) / 100 : 0;
      lines.push({
        ticketTypeId: g.tt.id,
        name: g.tt.name,
        unitPrice: avgUnit,
        quantity: g.qty
      });
    }

    const subtotal = [...groupedUnique.values()].reduce(
      (s, g) => s + lineSubtotalForQuantity(event, g.tt, g.qty),
      0
    );
    const commissionRate = await resolveOrganizerCommissionRate(
      event.organizer.commissionRate
    );
    const commission = calculateOrderCommission(subtotal, commissionRate);
    const primary = event.ticketTypes.find((t) => t.id === lines[0]!.ticketTypeId)!;

    return {
      user,
      event,
      ticketType: primary,
      lines,
      qty: lines.reduce((n, l) => n + l.quantity, 0),
      subtotal,
      commission
    };
  }

  const ticketType =
    (params.ticketTypeId
      ? event.ticketTypes.find((t) => t.id === params.ticketTypeId)
      : event.ticketTypes.find((t) => !isSalesClosedTicketType(t))) ??
    event.ticketTypes[0];

  if (!ticketType) throw new Error('Aktif bilet türü bulunamadı');
  assertTicketTypeSellable(ticketType, event.isFree);

  const qty = Math.min(Math.max(params.quantity, 1), 10);
  if (ticketType.sold + ticketType.held + qty > ticketType.capacity) {
    throw new Error('Yeterli bilet kalmadı');
  }

  const subtotal = lineSubtotalForQuantity(event, ticketType, qty);
  const avgUnit = qty > 0 ? Math.round((subtotal / qty) * 100) / 100 : 0;
  const commissionRate = await resolveOrganizerCommissionRate(event.organizer.commissionRate);
  const commission = calculateOrderCommission(subtotal, commissionRate);
  const lines: CheckoutLineItem[] = [
    {
      ticketTypeId: ticketType.id,
      name: ticketType.name,
      unitPrice: avgUnit,
      quantity: qty
    }
  ];

  return { user, event, ticketType, lines, qty, subtotal, commission };
}

export async function getCheckoutTicketTypes(
  eventSlug: string
): Promise<CheckoutTicketType[]> {
  await ensureDbConnection();
  const event = await prisma.event.findFirst({
    where: { slug: eventSlug, status: 'published', deletedAt: null },
    select: {
      id: true,
      isFree: true,
      saleDiscountPercent: true,
      saleDiscountTicketTypeIds: true,
      saleDiscountActive: true,
      saleDiscountEndsAt: true,
      ticketTypes: {
        where: { status: 'active', deletedAt: null },
        orderBy: { price: 'asc' },
        select: {
          id: true,
          name: true,
          description: true,
          type: true,
          price: true,
          currency: true,
          capacity: true,
          sold: true,
          held: true,
          seatsPerUnit: true,
          showLowStockBadge: true,
          status: true,
          invitationOnly: true,
          _count: {
            select: {
              purchasedTickets: {
                where: { deletedAt: null, status: { in: ['VALID', 'USED'] } }
              }
            }
          }
        }
      }
    }
  });
  if (!event) return [];

  let saleCampaignType = 'percent';
  try {
    const campaignRows = await prisma.$queryRaw<
      Array<{ sale_campaign_type: string | null }>
    >`
      SELECT sale_campaign_type FROM events WHERE id = ${event.id}::uuid LIMIT 1
    `;
    saleCampaignType = campaignRows[0]?.sale_campaign_type ?? 'percent';
  } catch {
    /* kolon henüz yoksa percent */
  }
  const saleFields = {
    ...event,
    saleCampaignType
  };
  // İptal edilen biletler her zaman deletedAt işaretlenmediğinden (admin iptal
  // yolu status'u CANCELLED yapar ama deletedAt'ı boş bırakabilir), sayaç kayabilir.
  // Gerçek satılan sayıyı canlı sayımla düzelt — kaymışsa DB'yi de senkronla.
  await Promise.all(
    event.ticketTypes
      .filter((tt) => tt.sold !== tt._count.purchasedTickets)
      .map((tt) =>
        prisma.ticketType.update({
          where: { id: tt.id },
          data: { sold: tt._count.purchasedTickets }
        })
      )
  );

  return filterAvailableCheckoutTicketTypes(
    event.ticketTypes
      .filter((tt) => event.isFree || tt.price > 0)
      .map((tt) => {
        const eff = effectiveTicketPrice(saleFields, tt);
        return {
          id: tt.id,
          name: tt.name,
          description: tt.description ?? '',
          type: tt.type,
          price: eff.unitPrice,
          listPrice: eff.listPrice,
          isOnSale: eff.isOnSale,
          discountPercent: eff.discountPercent,
          isBogo: eff.isBogo,
          currency: tt.currency,
          capacity: tt.capacity,
          // Ödeme bekleyen rezervasyonlar da satılabilir adetten düşer
          sold: tt._count.purchasedTickets + tt.held,
          seatsPerUnit: Math.max(1, tt.seatsPerUnit ?? 1),
          showLowStockBadge: tt.showLowStockBadge,
          status: tt.status === 'sold_out' ? 'sold_out' : 'active',
          allowsZeroPrice: Boolean(event.isFree),
          invitationOnly: tt.invitationOnly
        };
      })
  );
}

export async function createCheckout(params: {
  firebaseUid?: string;
  eventSlug: string;
  quantity: number;
  ticketTypeId?: string;
  /** Çoklu koltuk seçimi — her id için quantity=1 OrderItem */
  ticketTypeIds?: string[];
  /** Kategori biletlerinde seçilen koltuk unit id’leri (ticketTypeIds ile paralel) */
  seatUnitIds?: string[];
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
  couponCode?: string;
  billing?: UserBillingInput;
}): Promise<CheckoutResult> {
  const attendeeName = params.attendeeName.trim();
  const attendeeEmail = params.attendeeEmail.trim().toLowerCase();
  const attendeePhone = params.attendeePhone;

  const user = await resolveCheckoutUser({
    firebaseUid: params.firebaseUid,
    attendeeName,
    attendeeEmail
  });

  const { event, lines, qty, subtotal, commission } = await loadCheckoutContext({
    userId: user.id,
    eventSlug: params.eventSlug,
    quantity: params.quantity,
    ticketTypeId: params.ticketTypeId,
    ticketTypeIds: params.ticketTypeIds,
    seatUnitIds: params.seatUnitIds
  });

  const flatSeatIds = lines.flatMap((l) => l.seatUnitIds ?? []);
  const seatsRef =
    flatSeatIds.length > 0 ? `seats:${flatSeatIds.join(',')}` : null;

  let discount = 0;
  let appliedCouponId: string | undefined;
  let appliedCouponCode: string | undefined;

  if (params.couponCode?.trim()) {
    const coupon = await validateCoupon({
      code: params.couponCode,
      eventId: event.id,
      organizerId: event.organizerId,
      subtotal
    });
    discount = coupon.discount;
    appliedCouponId = coupon.couponId;
    appliedCouponCode = coupon.code;
  }

  const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
  const isPaidCheckout = total > 0 && !event.isFree;

  if (isPaidCheckout) {
    // Satış kilidi: sipariş, koltuk tutma veya fatura profili yazılmadan önce.
    assertPaidCheckoutEnabled();
    // Sağlayıcı yapılandırması (R13): yetim sipariş/koltuk tutma kalmasın.
    assertCheckoutProviderReady();
    // Organizatör/etkinlik/bilet hazırlığı + pilot politikası — sepetle aynı kural.
    await assertPaidCheckoutAllowed({
      kind: 'single',
      authenticated: Boolean(params.firebaseUid) && user.firebaseUid === params.firebaseUid,
      couponCode: appliedCouponCode ?? params.couponCode,
      events: [{ eventId: event.id, lines }]
    });
  }
  const billingSnapshot = await prepareCheckoutBilling({
    user,
    firebaseUid: params.firebaseUid,
    billing: params.billing,
    isPaidCheckout
  });

  if (total <= 0 || event.isFree) {
    const orderId = await fulfillFreeOrder({
      billingSnapshot,
      userId: user.id,
      eventId: event.id,
      organizerId: event.organizerId,
      lines,
      attendeeName,
      attendeeEmail,
      attendeePhone,
      discount,
      couponCode: appliedCouponCode,
      couponId: appliedCouponId
    });
    return {
      orderId,
      status: 'paid',
      ticketCount: qty,
      provider: 'free'
    };
  }

  const providerName = getPaymentProviderName();
  const base = getAppBaseUrl();

  const reusable = await findReusablePendingCheckout({
    userId: user.id,
    eventId: event.id,
    total,
    lines,
    provider: providerName,
    billingSnapshot
  });
  if (reusable) {
    return {
      orderId: reusable.id,
      status: 'pending',
      redirectUrl: paymentPageRedirectUrl(reusable.id, providerName),
      provider: providerName
    };
  }

  const order = await prisma.$transaction(async (tx) => {
    const created = await tx.order.create({
      data: {
        userId: user.id,
        eventId: event.id,
        organizerId: event.organizerId,
        subtotal,
        discount,
        commission,
        total,
        status: 'pending',
        paymentProvider: providerName,
        expiresAt: pendingExpiresAt(),
        couponCode: appliedCouponCode ?? null,
        attendeeName,
        attendeeEmail,
        attendeePhone,
        billingSnapshot,
        items: {
          create: lines.map((line) => ({
            ticketTypeId: line.ticketTypeId,
            quantity: line.quantity,
            unitPrice: line.unitPrice
          }))
        }
      },
      include: { items: true }
    });

    await tx.transaction.create({
      data: {
        orderId: created.id,
        organizerId: event.organizerId,
        amount: subtotal,
        status: 'pending',
        provider: providerName,
        providerRef: seatsRef
      }
    });

    // Kupon kullanımı atomik ayrılır (used_count < max_uses); limit dolduysa
    // işlem geri alınır. Callback sayacı artırmaz, yalnızca kesinleştirir.
    if (appliedCouponId) {
      await reserveCouponUseInTx(tx, { couponId: appliedCouponId, orderId: created.id });
    }

    // Atomik stok rezervasyonu (sold + held + adet <= kapasite). Yer yoksa işlem
    // geri alınır: sipariş, rezervasyon ve koltuk kilidi oluşmaz.
    const names = new Map(lines.map((line) => [line.ticketTypeId, line.name]));
    await reserveStockForOrderItemsInTx(tx, {
      orderId: created.id,
      items: created.items.map((item) => ({
        id: item.id,
        ticketTypeId: item.ticketTypeId,
        quantity: item.quantity,
        name: names.get(item.ticketTypeId)
      }))
    });

    await createSeatHoldsForOrder(tx, {
      eventId: event.id,
      orderId: created.id,
      seatUnitIds: flatSeatIds,
      expiresAt: created.expiresAt ?? pendingExpiresAt()
    });

    return created;
  });

  const payment = await startPaymentCheckout({
    orderId: order.id,
    amount: total,
    currency: 'TRY',
    buyer: {
      id: user.id,
      email: user.email,
      name: user.displayName || undefined
    },
    items: lines.map((line) => ({
      id: line.ticketTypeId,
      name: line.name,
      price: line.unitPrice,
      quantity: line.quantity
    })),
    eventTitle: event.title,
    successUrl: `${base}/etkinlik/${event.slug}/bilet/basarili?order=${order.id}`,
    failureUrl: `${base}/odeme/basarisiz?order=${order.id}`,
    callbackUrl: `${base}/api/payments/callback/${providerName}`
  });

  await prisma.order.update({
    where: { id: order.id },
    data: { paymentSessionId: payment.sessionId }
  });

  return {
    orderId: order.id,
    status: 'pending',
    redirectUrl:
      payment.provider === 'iyzico' || payment.provider === 'tosla'
        ? paymentPageRedirectUrl(order.id, payment.provider)
        : payment.checkoutUrl,
    provider: payment.provider
  };
}

export async function fulfillFreeOrder(params: {
  userId: string;
  eventId: string;
  organizerId: string;
  lines: CheckoutLineItem[];
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
  discount?: number;
  couponCode?: string;
  couponId?: string;
  /** Sipariş fatura snapshot'ı; verilmezse boş bireysel snapshot yazılır. */
  billingSnapshot?: OrderBillingSnapshot;
}): Promise<string> {
  const subtotal = params.lines.reduce(
    (s, l) => s + l.unitPrice * l.quantity,
    0
  );
  const discount = params.discount ?? 0;
  const total = Math.max(0, subtotal - discount);

  const order = await prisma.$transaction(async (tx) => {
    for (const line of params.lines) {
      const ticketType = await tx.ticketType.findUnique({
        where: { id: line.ticketTypeId }
      });
      if (!ticketType || ticketType.sold + ticketType.held + line.quantity > ticketType.capacity) {
        throw new Error(`"${line.name}" için yeterli bilet kalmadı`);
      }
    }

    const created = await tx.order.create({
      data: {
        userId: params.userId,
        eventId: params.eventId,
        organizerId: params.organizerId,
        subtotal,
        discount,
        total,
        status: 'paid',
        paymentProvider: 'free',
        paymentId: `free_${Date.now()}`,
        paidAt: new Date(),
        couponCode: params.couponCode ?? null,
        attendeeName: params.attendeeName,
        attendeeEmail: params.attendeeEmail,
        attendeePhone: params.attendeePhone,
        billingSnapshot: params.billingSnapshot ?? { ...EMPTY_ORDER_BILLING_SNAPSHOT },
        items: {
          create: params.lines.map((line) => ({
            ticketTypeId: line.ticketTypeId,
            quantity: line.quantity,
            unitPrice: line.unitPrice
          }))
        }
      }
    });

    await tx.transaction.create({
      data: {
        orderId: created.id,
        organizerId: params.organizerId,
        amount: subtotal,
        status: 'completed',
        provider: 'free',
        providerRef: created.paymentId
      }
    });

    // Ücretsiz siparişte kupon kullanımı aynı işlemde kesinleşir (limit koşullu)
    if (params.couponId) {
      await reserveCouponUseInTx(tx, {
        couponId: params.couponId,
        orderId: created.id,
        status: 'confirmed'
      });
    }

    // Muhasebe işi sipariş ile atomik açılır (RC muhasebe; lib/accounting/jobs.ts)
    await enqueueSaleAccounting(tx, [created.id], 'fulfillment');

    for (const line of params.lines) {
      await issueTickets(tx, {
        orderId: created.id,
        userId: params.userId,
        eventId: params.eventId,
        ticketTypeId: line.ticketTypeId,
        quantity: line.quantity,
        attendeeName: params.attendeeName,
        attendeeEmail: params.attendeeEmail,
        attendeePhone: params.attendeePhone,
        seatUnitIds: line.seatUnitIds
      });
    }

    return created;
  });

  // Sipariş sonrası işler (fatura, mail, bildirim) — Vercel serverless HTTP
  // cevabı döner dönmez fonksiyonu dondurabildiği için `void promise` yerine
  // `after()` kullanılıyor: cevap gönderildikten sonra da fonksiyon bu iş
  // bitene kadar canlı tutulur (aksi halde fatura kesimi sessizce yarıda kesilebiliyordu).
  after(async () => {
    try {
      // Hata iş satırına yazılır ve muhasebe cron'u yeniden dener
      const { runSaleAccountingNow } = await import('@/lib/accounting/jobs');
      await runSaleAccountingNow(order.id);
    } catch (err) {
      console.error('[accounting] free order', order.id, err);
    }

    try {
      const { sendTicketPurchaseEmail } = await import(
        '@/lib/email/send-ticket-purchase-email'
      );
      await sendTicketPurchaseEmail(order.id);
    } catch (err) {
      console.error('[email] free order confirmation', order.id, err);
    }

    try {
      const ev = await prisma.event.findUnique({
        where: { id: params.eventId },
        select: { title: true }
      });
      if (ev) await notifyTicketPurchase(params.userId, ev.title, order.id);
    } catch {
      /* bildirim best-effort */
    }
  });

  return order.id;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Ödeme anında etkinlik iptal edilmiş mi? Satırlar FOR SHARE kilitlenir:
 * eşzamanlı iptal (UPDATE) bu işlem bitene kadar bekler, bu işlem de
 * devam eden iptalin commit'ini bekleyip güncel durumu okur.
 */
async function assertEventsSellableForPaymentInTx(tx: Tx, eventIds: string[]): Promise<void> {
  if (eventIds.length === 0) return;
  const rows = await tx.$queryRaw<Array<{ id: string; status: string; deleted: boolean }>>`
    SELECT id::text AS id, status::text AS status, (deleted_at IS NOT NULL) AS deleted
    FROM events
    WHERE id = ANY(${eventIds}::uuid[])
    ORDER BY id
    FOR SHARE
  `;
  const blocked = rows.find((r) => r.status === 'cancelled' || r.deleted);
  if (blocked || rows.length < eventIds.length) {
    throw new FulfillmentError('event_cancelled', 'Etkinlik iptal edildi; bilet oluşturulmadı');
  }
}

async function issueTickets(
  tx: Tx,
  params: {
    orderId: string;
    userId: string;
    eventId: string;
    ticketTypeId: string;
    quantity: number;
    attendeeName?: string | null;
    attendeeEmail?: string | null;
    attendeePhone?: string | null;
    seatUnitIds?: string[];
    /** Ödeme bekleyen siparişin kalemi: varsa stok rezervasyonu satışa çevrilir */
    orderItemId?: string;
  }
): Promise<void> {
  const ticketType = await tx.ticketType.findUnique({
    where: { id: params.ticketTypeId }
  });
  if (!ticketType) throw new FulfillmentError('ticket_type_missing', 'Bilet türü bulunamadı');

  const units = Math.max(1, params.quantity);
  const seatsPerUnit = Math.max(1, ticketType.seatsPerUnit || 1);

  // Rezervasyon varsa tam bir kez satışa çevrilir; yoksa (ücretsiz sipariş,
  // süresi dolup bırakılmış rezervasyona geç ödeme, eski bekleyen sipariş)
  // yalnızca serbest kapasiteden: sold + held + adet <= kapasite.
  const fromHold = params.orderItemId
    ? await confirmStockHoldInTx(tx, { orderItemId: params.orderItemId, units })
    : false;
  if (!fromHold) {
    await takeFreeStockInTx(tx, { ticketTypeId: params.ticketTypeId, units });
  }

  const eventRow = await tx.event.findFirst({
    where: { id: params.eventId, deletedAt: null },
    select: { id: true, title: true, startDate: true }
  });
  const sessions = await loadSeriesSessionTargets(tx, params.eventId);
  const fallback = {
    eventId: params.eventId,
    startDate: eventRow?.startDate ?? new Date(),
    title: eventRow?.title ?? ''
  };
  const perUnitTargets = comboIssueTargets({
    ticketTypeName: ticketType.name,
    seatsPerUnit,
    sessions,
    fallback
  });
  const isComboSeries =
    isComboTicketName(ticketType.name) && sessions.length >= 2;
  const seatEventIds = isComboSeries
    ? sessions.map((session) => session.eventId)
    : [];

  const seatUnitIdFromName = parseSectionSeatUnitId(ticketType.name);
  const seatIds = params.seatUnitIds ?? [];

  for (let unitIndex = 0; unitIndex < units; unitIndex++) {
    for (let dayIndex = 0; dayIndex < perUnitTargets.length; dayIndex++) {
      const target = perUnitTargets[dayIndex]!;
      const ticketId = newTicketId();
      const personIndex = isComboSeries
        ? unitIndex
        : unitIndex * perUnitTargets.length + dayIndex;
      const seatFromList = seatIds[personIndex] ?? seatIds[unitIndex];
      const seatUnitId = seatFromList ?? seatUnitIdFromName;
      if (seatUnitId) {
        const lockEventIds =
          seatEventIds.length > 0 ? seatEventIds : [target.eventId];
        for (const lockEventId of lockEventIds) {
          await assertSeatFreeInTx(tx, {
            eventId: lockEventId,
            seatUnitId,
            orderId: params.orderId
          });
        }
      }
      const extra =
        !isComboSeries && perUnitTargets.length > 1 && !seatUnitId
          ? `(${dayIndex + 1}/${perUnitTargets.length})`
          : seatUnitId
            ? `· ${seatUnitId}`
            : undefined;
      await tx.purchasedTicket.create({
        data: {
          id: ticketId,
          orderId: params.orderId,
          ticketTypeId: params.ticketTypeId,
          userId: params.userId,
          eventId: target.eventId,
          ticketCode: generateTicketCode(),
          validationToken: generateValidationToken(ticketId, target.eventId),
          status: 'VALID',
          attendeeName: params.attendeeName
            ? comboDayAttendeeLabel(
                params.attendeeName,
                target,
                false,
                extra
              )
            : extra
              ? extra.replace(/^·\s*/, '')
              : null,
          attendeeEmail: params.attendeeEmail ?? null,
          attendeePhone: params.attendeePhone ?? null,
          seatUnitId: seatUnitId ?? null
        }
      });
    }
  }
}


async function fulfillCartGroupSiblingsInTx(
  tx: Tx,
  params: {
    cartGroupId: string;
    provider: PaymentProviderName;
    providerPaymentId: string;
    skipOrderId: string;
  }
): Promise<number> {
  const siblings = await tx.order.findMany({
    where: {
      cartGroupId: params.cartGroupId,
      id: { not: params.skipOrderId },
      deletedAt: null
    },
    include: { items: true, purchasedTickets: true }
  });

  let extraTickets = 0;
  for (const sibling of siblings) {
    if (sibling.status === 'paid') {
      extraTickets += sibling.purchasedTickets.length;
      continue;
    }
    const recoverable =
      sibling.status === 'pending' ||
      (sibling.status === 'cancelled' && sibling.purchasedTickets.length === 0);
    if (!recoverable) continue;
    if (sibling.paymentProvider !== params.provider) {
      throw new FulfillmentError(
        'provider_mismatch',
        'Sepet siparişinin ödeme sağlayıcısı uyuşmuyor'
      );
    }

    let ticketCount = sibling.purchasedTickets.length;
    if (ticketCount === 0) {
      const seatTxn = await tx.transaction.findFirst({
        where: { orderId: sibling.id, deletedAt: null },
        orderBy: { createdAt: 'asc' }
      });
      const allSeats = parseSeatsProviderRef(seatTxn?.providerRef);
      let seatCursor = 0;
      for (const item of sibling.items) {
        const seatUnitIds =
          allSeats.length > 0
            ? allSeats.slice(seatCursor, seatCursor + item.quantity)
            : undefined;
        seatCursor += item.quantity;
        await issueTickets(tx, {
          orderId: sibling.id,
          orderItemId: item.id,
          userId: sibling.userId,
          eventId: sibling.eventId,
          ticketTypeId: item.ticketTypeId,
          quantity: item.quantity,
          attendeeName: sibling.attendeeName,
          attendeeEmail: sibling.attendeeEmail,
          attendeePhone: sibling.attendeePhone,
          seatUnitIds
        });
        ticketCount += item.quantity;
      }
    }

    await tx.order.update({
      where: { id: sibling.id },
      data: {
        status: 'paid',
        // paymentProvider ezilmez: siparişin ödeme sağlayıcısı checkout'ta belirlenir
        paymentId: params.providerPaymentId,
        paidAt: new Date(),
        expiresAt: null
      }
    });

    await tx.transaction.updateMany({
      where: { orderId: sibling.id, status: { in: ['pending', 'failed'] } },
      data: {
        status: 'completed',
        provider: params.provider,
        providerRef: params.providerPaymentId
      }
    });

    extraTickets += ticketCount;
    await releaseSeatHoldsForOrders(tx, [sibling.id]);
  }

  return extraTickets;
}

export async function fulfillPaidOrder(params: {
  orderId: string;
  provider: PaymentProviderName;
  providerPaymentId: string;
}): Promise<{
  orderId: string;
  ticketCount: number;
  alreadyFulfilled: boolean;
  possibleDuplicate?: boolean;
  /** Bırakılmış kupon kullanımına geç ödeme: limit dolu olduğu hâlde sayıldı */
  couponOverLimit?: boolean;
}> {
  await ensureDbConnection();

  return prisma.$transaction(async (tx) => {
    // Tosla 20 karakterli orderId gönderir (kısaltılmış UUID); echo ile tam UUID
    // geri gelmezse prefix arama ile bul.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let resolvedOrderId = params.orderId;
    if (!UUID_RE.test(params.orderId) && params.orderId.length <= 32) {
      const prefix = params.orderId.toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 32);
      if (prefix) {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM orders
          WHERE REPLACE(id::text, '-', '') ILIKE ${prefix + '%'}
            AND deleted_at IS NULL
          LIMIT 1
        `;
        if (rows[0]?.id) {
          resolvedOrderId = rows[0].id;
        }
      }
    }

    // Eşzamanlı callback'ler (webhook + kullanıcı yönlendirmesi) aynı siparişi
    // iki kez biletlendirmesin: sipariş satırını işlem sonuna kadar kilitle.
    // İkinci istek kilidi bekler, ardından status='paid' görüp çıkar.
    // (Postgres'te hata işlemi iptal eder; yalnızca geçerli UUID ile çalıştır.)
    if (UUID_RE.test(resolvedOrderId)) {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${resolvedOrderId}::uuid FOR UPDATE`;
    }

    // Aynı İyzico paymentId ile zaten ödenmiş sipariş varsa tekrar charge/fulfill yok
    if (params.providerPaymentId) {
      const byPayment = await tx.order.findFirst({
        where: {
          paymentId: params.providerPaymentId,
          status: 'paid',
          deletedAt: null
        },
        include: { purchasedTickets: true }
      });
      if (byPayment && byPayment.id !== resolvedOrderId) {
        // Ödeme kimliği başka bir siparişe bağlı: yalnızca aynı sepet grubundaysa
        // (tek ödeme, çok sipariş) aynı tahsilat sayılır; aksi hâlde bu tahsilat
        // o siparişe iliştirilmez, incelemeye düşer.
        const self = await tx.order.findFirst({
          where: { id: resolvedOrderId, deletedAt: null },
          select: { cartGroupId: true }
        });
        if (!self?.cartGroupId || self.cartGroupId !== byPayment.cartGroupId) {
          throw new FulfillmentError(
            'payment_id_conflict',
            'Ödeme kimliği başka bir siparişe bağlı'
          );
        }
      }
      if (byPayment) {
        if (byPayment.cartGroupId) {
          await fulfillCartGroupSiblingsInTx(tx, {
            cartGroupId: byPayment.cartGroupId,
            provider: params.provider,
            providerPaymentId: params.providerPaymentId,
            skipOrderId: byPayment.id
          });
        }
        return {
          orderId: byPayment.id,
          ticketCount: byPayment.purchasedTickets.length,
          alreadyFulfilled: true
        };
      }
    }

    const order = await tx.order.findFirst({
      where: { id: resolvedOrderId, deletedAt: null },
      include: { items: true, purchasedTickets: true }
    });
    if (!order) throw new FulfillmentError('order_not_found', 'Sipariş bulunamadı');

    // Callback sağlayıcısı siparişin ödeme sağlayıcısı olmalı: geçerli bir Tosla
    // callback'i iyzico siparişini tamamlayamaz (sağlayıcı alanı da ezilmez).
    if (order.paymentProvider !== params.provider) {
      throw new FulfillmentError(
        'provider_mismatch',
        'Ödeme sağlayıcısı siparişle uyuşmuyor'
      );
    }

    if (order.status === 'paid') {
      // Aynı sipariş farklı bir ödeme kimliğiyle ikinci kez tahsil edildiyse bu
      // ödeme sahipsiz kalmasın: tahsilat kaydı manuel incelemeye düşer.
      if (
        params.providerPaymentId &&
        order.paymentId &&
        order.paymentId !== params.providerPaymentId
      ) {
        throw new FulfillmentError(
          'duplicate_capture_for_order',
          'Sipariş başka bir ödemeyle zaten tamamlanmış'
        );
      }
      return {
        orderId: order.id,
        ticketCount: order.purchasedTickets.length,
        alreadyFulfilled: true
      };
    }

    // PSP tahsil ettiyse cancelled/expired pending de tamamlanır (çift çekim önleme)
    const recoverable =
      order.status === 'pending' ||
      (order.status === 'cancelled' && order.purchasedTickets.length === 0);
    if (!recoverable) {
      throw new FulfillmentError('order_not_eligible', 'Sipariş ödeme için uygun değil');
    }

    // İptal edilmiş etkinliğe (seans dahil) gelen başarılı ödeme: bilet YOK.
    // Etkinlik satırları FOR SHARE ile kilitlenir; eşzamanlı bir iptal ya bu
    // işlemden önce görünür (bilet yok, tahsilat refund_required) ya da bu işlem
    // bitene kadar bekler (biletler iptal akışının kapsamına girer). Ertelenen
    // etkinlik (yalnızca tarih değişikliği) normal biletlenir.
    const groupEventIds = order.cartGroupId
      ? (
          await tx.order.findMany({
            where: { cartGroupId: order.cartGroupId, deletedAt: null },
            select: { eventId: true }
          })
        ).map((o) => o.eventId)
      : [order.eventId];
    await assertEventsSellableForPaymentInTx(tx, [...new Set([order.eventId, ...groupEventIds])]);

    // GÖREV 02: İptal edilmiş siparişe gelen geç tahsilat. Eskiden aynı
    // kullanıcının aynı etkinlikte başka bir ödenmiş siparişi varsa bu ödeme
    // sessizce o siparişe yönlendiriliyordu (para alınıyor, bilet/iade yok).
    // Ürün kuralı: kullanıcı başına bilet limiti yok, çoklu sipariş meşru.
    // Bu yüzden normal biletlendirme yapılır; olası tekrar alım yalnızca
    // admin incelemesi için işaretlenir (iade sebebi sayılmaz).
    let possibleDuplicate = false;
    if (order.status === 'cancelled') {
      const otherPaid = await tx.order.count({
        where: {
          userId: order.userId,
          eventId: order.eventId,
          status: 'paid',
          deletedAt: null,
          id: { not: order.id }
        }
      });
      possibleDuplicate = otherPaid > 0;
    }

    let ticketCount = order.purchasedTickets.length;
    if (ticketCount === 0) {
      const seatTxn = await tx.transaction.findFirst({
        where: { orderId: order.id, deletedAt: null },
        orderBy: { createdAt: 'asc' }
      });
      const allSeats = parseSeatsProviderRef(seatTxn?.providerRef);
      let seatCursor = 0;

      for (const item of order.items) {
        const seatUnitIds =
          allSeats.length > 0
            ? allSeats.slice(seatCursor, seatCursor + item.quantity)
            : undefined;
        seatCursor += item.quantity;
        await issueTickets(tx, {
          orderId: order.id,
          orderItemId: item.id,
          userId: order.userId,
          eventId: order.eventId,
          ticketTypeId: item.ticketTypeId,
          quantity: item.quantity,
          attendeeName: order.attendeeName,
          attendeeEmail: order.attendeeEmail,
          attendeePhone: order.attendeePhone,
          seatUnitIds
        });
        ticketCount += item.quantity;
      }
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        status: 'paid',
        // paymentProvider ezilmez (yukarıda callback sağlayıcısıyla eşleştiği doğrulandı)
        paymentId: params.providerPaymentId,
        paidAt: new Date(),
        // Callback gelene kadar süre dolmuş olabilir — ödeme alındıysa iptal etme
        expiresAt: null
      }
    });

    await tx.transaction.updateMany({
      where: { orderId: order.id, status: { in: ['pending', 'failed'] } },
      data: {
        status: 'completed',
        provider: params.provider,
        providerRef: params.providerPaymentId
      }
    });

    if (order.cartGroupId) {
      const siblingTickets = await fulfillCartGroupSiblingsInTx(tx, {
        cartGroupId: order.cartGroupId,
        provider: params.provider,
        providerPaymentId: params.providerPaymentId,
        skipOrderId: order.id
      });
      ticketCount += siblingTickets;
    }

    // Muhasebe işi ödeme ile atomik açılır: sipariş paid ise iş kaydı da vardır.
    // Fatura başarısı tahsilattan ayrı izlenir (RC muhasebe; lib/accounting/jobs.ts).
    const accountingOrderIds = order.cartGroupId
      ? (
          await tx.order.findMany({
            where: { cartGroupId: order.cartGroupId, status: 'paid', deletedAt: null },
            select: { id: true }
          })
        ).map((o) => o.id)
      : [];
    await enqueueSaleAccounting(tx, [order.id, ...accountingOrderIds], 'fulfillment');

    await releaseSeatHoldsForOrders(tx, [order.id]);

    // Kupon: ayrılmış kullanım kesinleşir (sayaç artmaz; yinelenen callback
    // buraya hiç gelmez — sipariş artık paid). Bırakılmış kullanım yeniden alınır.
    const coupon = await confirmCouponUseInTx(tx, order);

    return {
      orderId: order.id,
      ticketCount,
      alreadyFulfilled: false,
      possibleDuplicate,
      couponOverLimit: coupon === 'over_limit'
    };
  }).then(async (result) => {
    if (!result.alreadyFulfilled) {
      // Bkz. fulfillFreeOrder yorumu — `after()` fonksiyonu HTTP cevabından
      // sonra da bu işler (özellikle Paraşüt fatura kesimi) bitene kadar canlı tutar.
      after(async () => {
        const order = await prisma.order.findUnique({
          where: { id: result.orderId },
          select: {
            userId: true,
            cartGroupId: true,
            event: { select: { title: true } }
          }
        });
        // Kupon kullanımı burada sayılmaz: sipariş işleminde kesinleşti
        if (order) {
          await notifyTicketPurchase(order.userId, order.event.title, result.orderId).catch(
            () => {}
          );
        }

        try {
          // Hata iş satırına yazılır ve muhasebe cron'u yeniden dener
          const { runSaleAccountingNow } = await import('@/lib/accounting/jobs');
          await runSaleAccountingNow(result.orderId);
        } catch (err) {
          console.error('[accounting] paid order', result.orderId, err);
        }

        try {
          const { sendTicketPurchaseEmail } = await import(
            '@/lib/email/send-ticket-purchase-email'
          );
          await sendTicketPurchaseEmail(result.orderId);
        } catch (err) {
          console.error('[email] paid order confirmation', result.orderId, err);
        }

        if (order?.cartGroupId) {
          const siblings = await prisma.order.findMany({
            where: {
              cartGroupId: order.cartGroupId,
              id: { not: result.orderId },
              status: 'paid',
              deletedAt: null
            },
            select: {
              id: true,
              userId: true,
              event: { select: { title: true } }
            }
          });
          for (const sibling of siblings) {
            try {
              await notifyTicketPurchase(
                sibling.userId,
                sibling.event.title,
                sibling.id
              ).catch(() => {});
              const { runSaleAccountingNow } = await import(
                '@/lib/accounting/jobs'
              );
              await runSaleAccountingNow(sibling.id);
            } catch (err) {
              console.error('[accounting] cart sibling', sibling.id, err);
            }
            try {
              const { sendTicketPurchaseEmail } = await import(
                '@/lib/email/send-ticket-purchase-email'
              );
              await sendTicketPurchaseEmail(sibling.id);
            } catch (err) {
              console.error('[email] cart sibling', sibling.id, err);
            }
          }
        }
      });
    }
    return result;
  });
}

export async function failPendingOrder(params: {
  orderId: string;
  provider: PaymentProviderName;
  providerPaymentId?: string;
}): Promise<void> {
  await ensureDbConnection();

  await prisma.$transaction(async (tx) => {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let resolvedOrderId = params.orderId;
    if (!UUID_RE.test(params.orderId) && params.orderId.length <= 32) {
      const prefix = params.orderId.toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 32);
      if (prefix) {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM orders
          WHERE REPLACE(id::text, '-', '') ILIKE ${prefix + '%'}
            AND deleted_at IS NULL
          LIMIT 1
        `;
        if (rows[0]?.id) {
          resolvedOrderId = rows[0].id;
        }
      }
    }

    // fulfillPaidOrder ile aynı satır kilidi: gecikmiş bir başarısız-ödeme
    // callback'i, eşzamanlı olarak ödenmekte olan siparişi 'cancelled'a
    // çekmesin. Kilit sonrası durum yeniden okunur; ödenmişse dokunulmaz.
    if (UUID_RE.test(resolvedOrderId)) {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${resolvedOrderId}::uuid FOR UPDATE`;
    }
    const order = await tx.order.findUnique({ where: { id: resolvedOrderId } });
    if (!order || order.status !== 'pending') return;

    const orderIds = order.cartGroupId
      ? (
          await tx.order.findMany({
            where: { cartGroupId: order.cartGroupId, status: 'pending', deletedAt: null },
            select: { id: true }
          })
        ).map((o) => o.id)
      : [order.id];

    await tx.order.updateMany({
      // Yalnızca hâlâ bekleyen siparişler (sepet kardeşleri arada ödenmiş olabilir).
      where: { id: { in: orderIds }, status: 'pending' },
      data: {
        status: 'cancelled',
        paymentId: params.providerPaymentId || order.paymentId
      }
    });

    await tx.transaction.updateMany({
      where: { orderId: { in: orderIds }, status: 'pending' },
      data: { status: 'failed', providerRef: params.providerPaymentId }
    });

    await releaseSeatHoldsForOrders(tx, orderIds);
    await releaseStockHoldsForOrdersInTx(tx, orderIds, 'order_cancelled');
    await releaseCouponUsesInTx(tx, orderIds, 'order_cancelled');
  });
}

/**
 * Tahsilatı bilet üretemeyecek (refund_required) bekleyen / iptal siparişin
 * rezervasyonlarını bırakır (sepet grubu dahil). Ödenmiş siparişe dokunmaz.
 * Sipariş durumu değişmez; iptal kararı mutabakat/admin akışındadır.
 */
export async function releaseOrderReservations(params: {
  orderId: string;
  reason: string;
}): Promise<void> {
  await ensureDbConnection();
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${params.orderId}::uuid FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: params.orderId },
      select: { id: true, status: true, cartGroupId: true }
    });
    if (!order || order.status === 'paid') return;
    const orderIds = order.cartGroupId
      ? (
          await tx.order.findMany({
            where: { cartGroupId: order.cartGroupId, status: { not: 'paid' } },
            select: { id: true }
          })
        ).map((o) => o.id)
      : [order.id];
    await releaseStockHoldsForOrdersInTx(tx, orderIds, params.reason);
    await releaseCouponUsesInTx(tx, orderIds, params.reason);
  });
}

/**
 * Bekleme dışına çıkmış (iptal/iade edilmiş) siparişlerde kalmış aktif
 * rezervasyonları bırakır (ör. biletsiz tahsilat iadesi siparişi doğrudan
 * `refunded` yaptıysa). Mutabakat her turda çağırır.
 */
export async function releaseOrphanedReservations(
  limit = 100
): Promise<{ stock: number; coupons: number }> {
  await ensureDbConnection();
  const closed = { status: { in: ['cancelled', 'refunded'] as Array<'cancelled' | 'refunded'> } };
  const [holds, redemptions] = await Promise.all([
    prisma.ticketHold.findMany({
      where: { status: 'held', order: closed },
      select: { orderId: true },
      distinct: ['orderId'],
      take: limit
    }),
    prisma.couponRedemption.findMany({
      where: { status: 'reserved', order: closed },
      select: { orderId: true },
      take: limit
    })
  ]);
  const orderIds = [...new Set([...holds, ...redemptions].map((r) => r.orderId))];
  const total = { stock: 0, coupons: 0 };
  for (const orderId of orderIds) {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const o = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
      if (!o || o.status === 'pending' || o.status === 'paid') return { stock: 0, coupons: 0 };
      return {
        stock: await releaseStockHoldsForOrdersInTx(tx, [orderId], `order_${o.status}`),
        coupons: await releaseCouponUsesInTx(tx, [orderId], `order_${o.status}`)
      };
    });
    total.stock += res.stock;
    total.coupons += res.coupons;
  }
  return total;
}

export async function getOrderForUser(params: {
  orderId: string;
  firebaseUid: string;
}) {
  await ensureDbConnection();

  const user = await prisma.user.findFirst({
    where: { firebaseUid: params.firebaseUid, deletedAt: null }
  });
  if (!user) return null;

  return prisma.order.findFirst({
    where: { id: params.orderId, userId: user.id, deletedAt: null },
    include: {
      event: { select: { title: true, slug: true, coverImage: true } },
      purchasedTickets: { select: { id: true, status: true } },
      items: true
    }
  });
}

export async function getPaidOrderFirstTicket(params: {
  orderId: string;
  firebaseUid: string;
  eventSlug?: string;
}) {
  await ensureDbConnection();

  const user = await prisma.user.findFirst({
    where: { firebaseUid: params.firebaseUid, deletedAt: null }
  });
  if (!user) return null;

  const order = await prisma.order.findFirst({
    where: {
      id: params.orderId,
      userId: user.id,
      status: 'paid',
      deletedAt: null,
      ...(params.eventSlug ? { event: { slug: params.eventSlug } } : {})
    },
    include: {
      event: {
        include: {
          city: true,
          venue: true,
          category: true
        }
      },
      purchasedTickets: {
        take: 1,
        orderBy: { createdAt: 'asc' },
        include: { ticketType: true }
      }
    }
  });

  if (!order || order.purchasedTickets.length === 0) return null;

  const ticket = order.purchasedTickets[0];

  return {
    eventSlug: order.event.slug,
    eventTitle: order.event.title,
    eventDate: order.event.startDate,
    venue: order.event.venue?.name ?? 'Online',
    city: order.event.city.name,
    category: order.event.category.name,
    ticket: {
      id: ticket.id,
      ticketCode: ticket.ticketCode,
      validationToken: ticket.validationToken,
      holderName: ticket.attendeeName ?? order.attendeeName ?? 'Misafir',
      ticketTypeName: ticket.ticketType.name,
      qrData: buildTicketQrPayload({
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        validationToken: ticket.validationToken
      })
    }
  };
}

export async function expireStalePendingOrders(opts?: {
  /**
   * GÖREV 02 — iptalden önce PSP'de ödenip ödenmediği sorgulanır
   * (lib/payments/reconciliation.ts). false → bu çalıştırmada iptal edilmez.
   */
  shouldCancel?: (order: {
    id: string;
    paymentProvider: string;
    paymentSessionId: string | null;
    expiresAt: Date | null;
  }) => Promise<boolean>;
}): Promise<number> {
  await ensureDbConnection();
  const now = new Date();

  await prisma.seatHold.deleteMany({
    where: { expiresAt: { lt: now } }
  });

  const stale = await prisma.order.findMany({
    where: {
      status: 'pending',
      expiresAt: { lt: now },
      deletedAt: null,
      // PSP durumu belirsiz kalıp admin incelemesine alınmış siparişler otomatik
      // taranmaz/iptal edilmez (kararı admin verir; bkz. reconciliation.ts)
      NOT: {
        paymentCaptures: {
          some: { providerPaymentId: { startsWith: 'unverified:' }, status: 'manual_review' }
        }
      }
    },
    select: { id: true, paymentProvider: true, paymentSessionId: true, expiresAt: true },
    orderBy: { expiresAt: 'asc' },
    take: 100
  });

  let cancelled = 0;
  for (const order of stale) {
    if (opts?.shouldCancel && !(await opts.shouldCancel(order))) continue;
    await failPendingOrder({
      orderId: order.id,
      provider: (order.paymentProvider as PaymentProviderName) || 'mock'
    });
    cancelled += 1;
  }

  return cancelled;
}

/** @deprecated createCheckout kullanın */
export async function checkoutEvent(params: {
  firebaseUid: string;
  eventSlug: string;
  quantity: number;
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone: string;
}) {
  const result = await createCheckout(params);
  if (result.status === 'pending') {
    throw new Error('Ödeme oturumu başlatıldı — redirectUrl kullanın');
  }
  return { orderId: result.orderId, ticketCount: result.ticketCount! };
}

export async function listOrdersForAdmin(params?: {
  status?: string;
  limit?: number;
}) {
  await ensureDbConnection();

  return prisma.order.findMany({
    where: {
      deletedAt: null,
      ...(params?.status ? { status: params.status as never } : {})
    },
    include: {
      user: { select: { email: true, displayName: true } },
      event: { select: { title: true, slug: true } },
      organizer: { select: { name: true } },
      transactions: { orderBy: { createdAt: 'desc' }, take: 1 }
    },
    orderBy: { createdAt: 'desc' },
    take: params?.limit ?? 100
  });
}

export async function requestOrderRefund(params: {
  orderId: string;
  reason?: string;
}): Promise<{ ok: boolean; message: string }> {
  const { processOrderRefund } = await import('@/lib/services/order-refund');
  return processOrderRefund({
    orderId: params.orderId,
    reason: params.reason
  });
}
