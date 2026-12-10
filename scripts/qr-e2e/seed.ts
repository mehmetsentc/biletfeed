/**
 * QR kapı tarayıcı E2E için yerel, sentetik veri. Yalnızca yerel PostgreSQL.
 * Çıktı: bilet QR içerikleri ve kapı kodları (JSON, stdout).
 */
import { PrismaClient } from '@prisma/client';

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* geçersiz URL aşağıda reddedilir */
  }
  if (host !== 'localhost' && host !== '127.0.0.1') throw new Error('Yalnızca yerel veritabanı');
  const db = new PrismaClient();
  const tag = `qr${Date.now()}`;
  const mk = (s: string) =>
    db.user.create({ data: { firebaseUid: `${tag}-${s}`, email: `${tag}-${s}@example.test`, displayName: s } });
  const [ownerA, ownerB, buyer] = await Promise.all([mk('a'), mk('b'), mk('buyer')]);
  const orgA = await db.organizer.create({ data: { slug: `${tag}-a`, name: 'QR Org A', description: 'x', ownerId: ownerA.id, status: 'approved' } });
  const orgB = await db.organizer.create({ data: { slug: `${tag}-b`, name: 'QR Org B', description: 'x', ownerId: ownerB.id, status: 'approved' } });
  const city = await db.city.create({ data: { slug: `${tag}-c`, name: 'C' } });
  const category = await db.category.create({ data: { slug: `${tag}-k`, name: 'K' } });
  const start = new Date(Date.now() + 2 * 36e5);
  const mkEvent = (org: string, slug: string) =>
    db.event.create({
      data: {
        slug: `${tag}-${slug}`, title: `QR ${slug}`, description: 'x', organizerId: org, cityId: city.id,
        categoryId: category.id, coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5), status: 'published',
        ticketTypes: { create: { name: 'Genel', price: 100, quantity: 100, capacity: 100, saleStartDate: new Date(Date.now() - 864e5), saleEndDate: start } }
      },
      include: { ticketTypes: true }
    });
  const evA = await mkEvent(orgA.id, 'a');
  const evB = await mkEvent(orgB.id, 'b');

  const { fulfillPaidOrder } = await import('@/lib/services/orders');
  const { buildTicketQrPayload } = await import('@/lib/tickets/sign');
  async function ticket(ev: typeof evA, org: string, label: string) {
    const order = await db.order.create({
      data: { userId: buyer.id, eventId: ev.id, organizerId: org, subtotal: 100, total: 100, paymentProvider: 'iyzico', status: 'pending',
        items: { create: { ticketTypeId: ev.ticketTypes[0].id, quantity: 1, unitPrice: 100 } } }
    });
    // Bilet işlem içinde oluşur; istek dışı çalıştırmada `after()` yan işleri (e-posta/fatura) atlanır.
    await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-${label}` }).catch((e: Error) => {
      if (!/outside a request scope/.test(e.message)) throw e;
    });
    const t = await db.purchasedTicket.findFirstOrThrow({ where: { orderId: order.id } });
    const qr = buildTicketQrPayload({ ticketId: t.id, ticketCode: t.ticketCode, validationToken: t.validationToken });
    return { id: t.id, orderId: order.id, code: t.ticketCode, qr };
  }
  const valid = await ticket(evA, orgA.id, 'valid');
  const concurrent = await ticket(evA, orgA.id, 'concurrent');
  const offline = await ticket(evA, orgA.id, 'offline');
  const used = await ticket(evA, orgA.id, 'used');
  const cancelled = await ticket(evA, orgA.id, 'cancelled');
  const refunded = await ticket(evA, orgA.id, 'refunded');
  const otherEvent = await ticket(evB, orgB.id, 'other');

  await db.purchasedTicket.update({ where: { id: used.id }, data: { status: 'USED', entryCount: 1 } });
  const { processOrderRefund } = await import('@/lib/services/order-refund');
  await processOrderRefund({ orderId: cancelled.orderId, cancelOnly: true, reason: 'QR E2E' });
  await db.purchasedTicket.update({ where: { id: refunded.id }, data: { status: 'REFUNDED' } });

  const { createScannerGateCode } = await import('@/lib/auth/scanner-gate');
  const gateA = await createScannerGateCode({ organizerId: orgA.id, eventId: evA.id, uid: ownerA.firebaseUid, email: ownerA.email, role: 'ROLE_ORGANIZER' });
  const gateB = await createScannerGateCode({ organizerId: orgB.id, eventId: evB.id, uid: ownerB.firebaseUid, email: ownerB.email, role: 'ROLE_ORGANIZER' });

  console.log(JSON.stringify({ gateA: gateA.redeemCode, gateB: gateB.redeemCode, evA: evA.id, tickets: { valid, concurrent, offline, used, cancelled, refunded, otherEvent } }));
  await db.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
