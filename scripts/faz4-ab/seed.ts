/** FAZ 4 A/B izolasyon testi — yalnız yerel PostgreSQL, sentetik veri. */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { buildSessionCookie } from '@/lib/auth/session';

const host = new URL(process.env.DATABASE_URL ?? 'x://invalid').hostname;
if (host !== 'localhost' && host !== '127.0.0.1') throw new Error('Yalnızca yerel veritabanı');
if (!process.env.NEXTAUTH_SECRET?.startsWith('local-faz4-ab-only-')) throw new Error('Yerel test sırrı gerekli');

const db = new PrismaClient();
const tok = () => randomBytes(24).toString('hex');

async function main() {
  const mk = (s: string, name: string) =>
    db.user.create({ data: { firebaseUid: `faz4-${s}`, email: `faz4-${s}@example.test`, displayName: name } });
  const [A, B, O] = [await mk('a', 'Ayşe Sentetik'), await mk('b', 'Berk Sentetik'), await mk('o', 'Org Sahibi')];
  const org = await db.organizer.create({ data: { slug: 'faz4-org', name: 'Sentetik Sahne', description: 'Test organizatörü', ownerId: O.id, status: 'approved', verified: true } });
  const city = await db.city.create({ data: { slug: 'istanbul', name: 'İstanbul' } });
  const cat = await db.category.create({ data: { slug: 'konser', name: 'Konser' } });
  const day = 864e5;
  const mkEvent = (slug: string, title: string, offsetDays: number) => {
    const start = new Date(Date.now() + offsetDays * day);
    return db.event.create({
      data: {
        slug, title, description: 'Sentetik etkinlik', organizerId: org.id, cityId: city.id, categoryId: cat.id,
        coverImage: '/og-default.jpg', startDate: start, endDate: new Date(start.getTime() + 3 * 36e5), status: 'published',
        ticketTypes: { create: { name: 'Genel Giriş', price: 450, quantity: 100, capacity: 100, saleStartDate: new Date(Date.now() - 30 * day), saleEndDate: start } }
      },
      include: { ticketTypes: true }
    });
  };
  const evUp = await mkEvent('faz4-yaklasan-konser', 'Yaklaşan Konser (sentetik)', 10);
  const evPast = await mkEvent('faz4-gecmis-konser', 'Geçmiş Konser (sentetik)', -10);
  const evB = await mkEvent('faz4-b-etkinligi', 'B Kullanıcısının Etkinliği (sentetik)', 5);

  async function order(user: typeof A, ev: typeof evUp, n: number, status: string, statuses: string[] = []) {
    const o = await db.order.create({
      data: {
        userId: user.id, eventId: ev.id, organizerId: org.id, subtotal: 450 * n, total: 450 * n, paymentProvider: 'mock', status: status as never,
        paidAt: status === 'paid' ? new Date() : null, expiresAt: status === 'pending' ? new Date(Date.now() - 36e5) : null,
        items: { create: { ticketTypeId: ev.ticketTypes[0].id, quantity: n, unitPrice: 450 } }
      }
    });
    const tickets = [];
    for (const [i, st] of statuses.entries()) {
      tickets.push(await db.purchasedTicket.create({
        data: { orderId: o.id, ticketTypeId: ev.ticketTypes[0].id, ticketCode: `F4-${user.firebaseUid.slice(-1).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}-${i}`,
          userId: user.id, eventId: ev.id, validationToken: tok(), status: st as never, attendeeName: user.displayName, attendeeEmail: user.email }
      }));
    }
    return { o, tickets };
  }
  const aUp = await order(A, evUp, 2, 'paid', ['VALID', 'VALID']);
  const aPast = await order(A, evPast, 1, 'paid', ['USED']);
  const aRef = await order(A, evUp, 1, 'refunded', ['REFUNDED']);
  const aExpired = await order(A, evUp, 1, 'pending');
  const bUp = await order(B, evB, 1, 'paid', ['VALID']);

  const transfer = await db.ticketTransfer.create({ data: { ticketId: aUp.tickets[1].id, fromUserId: A.id, toEmail: B.email, status: 'pending' } });
  const nA = await db.notification.create({ data: { userId: A.id, title: 'A bildirimi: biletiniz hazır', body: 'Sentetik', type: 'ticket_purchase', data: { orderId: aUp.o.id } } });
  const nB = await db.notification.create({ data: { userId: B.id, title: 'B GIZLI bildirimi', body: 'Sentetik', type: 'ticket_purchase', data: { orderId: bUp.o.id } } });
  await db.favorite.create({ data: { userId: A.id, eventId: evUp.id } });
  await db.favorite.create({ data: { userId: B.id, eventId: evB.id } });
  await db.follower.create({ data: { userId: A.id, organizerId: org.id } }).catch(() => null);

  const cookie = (u: typeof A) => buildSessionCookie(u.firebaseUid, u.email, 'ROLE_USER' as never);
  writeFileSync(process.argv[2], JSON.stringify({
    cookieA: cookie(A), cookieB: cookie(B),
    A: { id: A.id, t1: aUp.tickets[0].id, t2: aUp.tickets[1].id, used: aPast.tickets[0].id, refunded: aRef.tickets[0].id,
      orderPaid: aUp.o.id, orderExpired: aExpired.o.id, notif: nA.id, tokens: [...aUp.tickets, ...aPast.tickets, ...aRef.tickets].map((t) => t.validationToken) },
    B: { id: B.id, t1: bUp.tickets[0].id, orderPaid: bUp.o.id, notif: nB.id, token: bUp.tickets[0].validationToken },
    transferId: transfer.id, evUp: evUp.id, evB: evB.id
  }, null, 2));
  console.log('seed ok');
}
main().finally(() => db.$disconnect());
