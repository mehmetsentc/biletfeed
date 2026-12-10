/**
 * FAZ 4 kapanış — bilet aktarımı ve QR güvenliği (gerçek yerel PostgreSQL).
 *
 * Gerçek kapı doğrulaması (`validateTicketInput`) çağrılır; yalnız sayfa
 * erişimi değil, okutma sonucu test edilir. E-posta ve bildirim gönderilmez.
 * Ödeme, sipariş tutarı veya kapasite hesaplarına dokunulmaz.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('@/lib/accounting/email', () => ({ queueEmail: vi.fn(async () => undefined) }));
vi.mock('@/lib/services/notifications', () => ({ createNotification: vi.fn(async () => undefined) }));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

suite('bilet aktarımı ve QR güvenliği (gerçek PostgreSQL)', () => {
  let db: PrismaClient;
  const tag = `tr${Date.now()}`;
  type U = { id: string; firebaseUid: string; email: string };
  let A: U, B: U, C: U;
  let orgId: string, eventId: string, ticketTypeId: string, endedEventId: string, endedTypeId: string;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    db = new PrismaClient({ datasourceUrl: url });
    const mk = (s: string) =>
      db.user.create({
        data: { firebaseUid: `${tag}-${s}`, email: `${tag}-${s}@example.test`, displayName: s.toUpperCase() },
        select: { id: true, firebaseUid: true, email: true }
      });
    [A, B, C] = await Promise.all([mk('a'), mk('b'), mk('c')]);
    const owner = await mk('owner');
    const org = await db.organizer.create({
      data: { slug: `${tag}-o`, name: 'Sentetik Org', description: 'x', ownerId: owner.id, status: 'approved' }
    });
    orgId = org.id;
    const city = await db.city.create({ data: { slug: `${tag}-c`, name: 'C' } });
    const category = await db.category.create({ data: { slug: `${tag}-k`, name: 'K' } });
    const mkEvent = async (slug: string, startOffsetMs: number) => {
      const start = new Date(Date.now() + startOffsetMs);
      return db.event.create({
        data: {
          slug: `${tag}-${slug}`,
          title: slug,
          description: 'x',
          organizerId: orgId,
          cityId: city.id,
          categoryId: category.id,
          coverImage: 'https://example.test/c.jpg',
          startDate: start,
          endDate: new Date(start.getTime() + 3 * 36e5),
          status: 'published',
          ticketTypes: {
            create: {
              name: 'Genel',
              price: 100,
              quantity: 100,
              capacity: 100,
              sold: 10,
              saleStartDate: new Date(Date.now() - 864e5),
              saleEndDate: start
            }
          }
        },
        include: { ticketTypes: true }
      });
    };
    const ev = await mkEvent('up', 5 * 864e5);
    eventId = ev.id;
    ticketTypeId = ev.ticketTypes[0].id;
    const ended = await mkEvent('ended', -2 * 864e5);
    endedEventId = ended.id;
    endedTypeId = ended.ticketTypes[0].id;
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  async function ticketFor(owner: U, status: 'VALID' | 'USED' | 'CANCELLED' | 'REFUNDED' = 'VALID', ended = false) {
    const { generateTicketCode, generateValidationToken } = await import('@/lib/tickets/sign');
    const evId = ended ? endedEventId : eventId;
    const order = await db.order.create({
      data: { userId: owner.id, eventId: evId, organizerId: orgId, subtotal: 100, total: 100, paymentProvider: 'mock', status: 'paid' as never }
    });
    const created = await db.purchasedTicket.create({
      data: {
        orderId: order.id,
        ticketTypeId: ended ? endedTypeId : ticketTypeId,
        ticketCode: generateTicketCode(),
        userId: owner.id,
        eventId: evId,
        validationToken: 'pending',
        status
      }
    });
    return db.purchasedTicket.update({
      where: { id: created.id },
      data: { validationToken: generateValidationToken(created.id, evId) }
    });
  }

  async function startTransfer(ticketId: string, from: U, to: U) {
    const { initiateTicketTransfer } = await import('./ticket-transfers');
    return initiateTicketTransfer({ ticketId, fromFirebaseUid: from.firebaseUid, toEmail: to.email });
  }

  async function scan(t: { id: string; ticketCode: string; validationToken: string }, markUsed = false) {
    const { validateTicketInput } = await import('./ticket-validation');
    const { buildTicketQrPayload } = await import('@/lib/tickets/sign');
    return validateTicketInput({
      qrRaw: buildTicketQrPayload({ ticketId: t.id, ticketCode: t.ticketCode, validationToken: t.validationToken }),
      scannerUid: `${tag}-scanner`,
      scannerOrganizerId: orgId,
      markUsed
    });
  }

  async function scanCode(code: string, markUsed = false) {
    const { validateTicketInput } = await import('./ticket-validation');
    return validateTicketInput({ ticketCode: code, scannerUid: `${tag}-scanner`, scannerOrganizerId: orgId, markUsed });
  }

  async function errorCode(p: Promise<unknown>): Promise<string | null> {
    try {
      await p;
      return null;
    } catch (e) {
      return (e as { code?: string }).code ?? 'OTHER';
    }
  }

  it('1-4, 14-15: aktarım; eski QR/PDF/kod kapıda reddedilir, yeni sahip geçerli belge alır', async () => {
    const { acceptTicketTransfer } = await import('./ticket-transfers');
    const { getTicketById } = await import('./tickets');
    const old = await ticketFor(A);
    const orderBefore = await db.order.findUnique({ where: { id: old.orderId } });
    const soldBefore = (await db.ticketType.findUnique({ where: { id: ticketTypeId } }))!.sold;

    expect((await scan(old)).status).toBe('VALID');
    const { transferId } = await startTransfer(old.id, A, B);
    // Kabul öncesi bilet hâlâ A'da ve A'nın QR'ı geçerli
    expect((await scan(old)).status).toBe('VALID');

    await acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid });
    const fresh = (await db.purchasedTicket.findUnique({ where: { id: old.id } }))!;

    // Tek bilet, tek geçerli token: token, nonce ve kod yenilendi
    expect(fresh.userId).toBe(B.id);
    expect(fresh.validationToken).not.toBe(old.validationToken);
    expect(fresh.tokenNonce).toBeTruthy();
    expect(fresh.ticketCode).not.toBe(old.ticketCode);

    // 2. A'nın eski QR'ı (ekrandan / SVG'den) reddedilir
    expect((await scan(old)).status).toBe('INVALID');
    expect((await scan(old, true)).status).toBe('INVALID');
    // 4. Eski PDF'teki elle girilen bilet kodu da geçmez
    expect((await scanCode(old.ticketCode)).status).toBe('INVALID');
    // 3. B'nin yeni QR'ı geçerli (yalnız kontrol, kullanılmadı)
    expect((await scan(fresh)).status).toBe('VALID');

    // 14-15. Belge yetkisi: eski sahip açamaz, yeni sahip yeni token'lı QR alır
    expect(await getTicketById(old.id, A.firebaseUid)).toBeUndefined();
    const forB = await getTicketById(old.id, B.firebaseUid);
    expect(forB?.qrData).toContain(fresh.validationToken);
    expect(forB?.qrData).not.toContain(old.validationToken);

    // Sipariş, kapasite değişmedi; aktarım geçmişi korundu
    const orderAfter = await db.order.findUnique({ where: { id: old.orderId } });
    expect(orderAfter?.total).toBe(orderBefore?.total);
    expect(orderAfter?.userId).toBe(A.id);
    expect((await db.ticketType.findUnique({ where: { id: ticketTypeId } }))!.sold).toBe(soldBefore);
    const history = await db.ticketTransfer.findUnique({ where: { id: transferId } });
    expect(history?.status).toBe('completed');
    expect(history?.fromUserId).toBe(A.id);
    expect(history?.toUserId).toBe(B.id);
  });

  it('5: bilet yalnız bir kez kullanılabilir', async () => {
    const t = await ticketFor(A);
    expect((await scan(t, true)).status).toBe('VALID');
    expect((await scan(t, true)).status).toBe('USED');
  });

  it('6-8: kullanılmış, iptal ve iade edilmiş bilet aktarılamaz', async () => {
    for (const status of ['USED', 'CANCELLED', 'REFUNDED'] as const) {
      const t = await ticketFor(A, status);
      await expect(startTransfer(t.id, A, B)).rejects.toThrow(/Aktarılabilir bilet bulunamadı/);
    }
  });

  it('6-8 (kabul anı): aktarım başladıktan sonra iade / iptal / kullanım olursa kabul reddedilir', async () => {
    const { acceptTicketTransfer } = await import('./ticket-transfers');
    for (const status of ['USED', 'CANCELLED', 'REFUNDED'] as const) {
      const t = await ticketFor(A);
      const { transferId } = await startTransfer(t.id, A, B);
      await db.purchasedTicket.update({ where: { id: t.id }, data: { status } });
      expect(await errorCode(acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid }))).toBe('TICKET_NOT_TRANSFERABLE');
      const after = (await db.purchasedTicket.findUnique({ where: { id: t.id } }))!;
      expect(after.userId).toBe(A.id);
      expect(after.status).toBe(status);
      expect((await db.ticketTransfer.findUnique({ where: { id: transferId } }))?.status).toBe('pending');
    }
  });

  it('bitmiş etkinliğin biletinin aktarımı kabul edilemez', async () => {
    const { acceptTicketTransfer } = await import('./ticket-transfers');
    const t = await ticketFor(A, 'VALID', true);
    const { transferId } = await startTransfer(t.id, A, B);
    expect(await errorCode(acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid }))).toBe('EVENT_NOT_ACTIVE');
  });

  it('9: yetkisiz alıcı kabul edemez; gönderen kendi aktarımını kabul edemez', async () => {
    const { acceptTicketTransfer } = await import('./ticket-transfers');
    const t = await ticketFor(A);
    const { transferId } = await startTransfer(t.id, A, B);
    expect(await errorCode(acceptTicketTransfer({ transferId, firebaseUid: C.firebaseUid }))).toBe('FORBIDDEN');
    expect(await errorCode(acceptTicketTransfer({ transferId, firebaseUid: A.firebaseUid }))).toBe('FORBIDDEN');
    expect((await db.purchasedTicket.findUnique({ where: { id: t.id } }))?.userId).toBe(A.id);
  });

  it('10: aynı aktarım iki kez kabul edilemez (ardışık ve eşzamanlı)', async () => {
    const { acceptTicketTransfer } = await import('./ticket-transfers');
    const t1 = await ticketFor(A);
    const r1 = await startTransfer(t1.id, A, B);
    await acceptTicketTransfer({ transferId: r1.transferId, firebaseUid: B.firebaseUid });
    expect(await errorCode(acceptTicketTransfer({ transferId: r1.transferId, firebaseUid: B.firebaseUid }))).toBe('ALREADY_COMPLETED');

    const t2 = await ticketFor(A);
    const r2 = await startTransfer(t2.id, A, B);
    const results = await Promise.allSettled([
      acceptTicketTransfer({ transferId: r2.transferId, firebaseUid: B.firebaseUid }),
      acceptTicketTransfer({ transferId: r2.transferId, firebaseUid: B.firebaseUid }),
      acceptTicketTransfer({ transferId: r2.transferId, firebaseUid: B.firebaseUid })
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const tokensBefore = t2.validationToken;
    const after = (await db.purchasedTicket.findUnique({ where: { id: t2.id } }))!;
    expect(after.userId).toBe(B.id);
    expect(after.validationToken).not.toBe(tokensBefore);
  });

  it('11: eşzamanlı QR okutma ve aktarım kabulünden yalnız izin verilen sonuç oluşur', async () => {
    const { acceptTicketTransfer } = await import('./ticket-transfers');
    for (let i = 0; i < 6; i++) {
      const t = await ticketFor(A);
      const { transferId } = await startTransfer(t.id, A, B);
      const [scanRes, acceptRes] = await Promise.allSettled([
        scan(t, true),
        acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid })
      ]);
      const scanned = scanRes.status === 'fulfilled' && scanRes.value.status === 'VALID';
      const accepted = acceptRes.status === 'fulfilled';
      const after = (await db.purchasedTicket.findUnique({ where: { id: t.id } }))!;
      // Tam olarak biri başarılı olur
      expect(scanned !== accepted).toBe(true);
      if (scanned) {
        expect(after.userId).toBe(A.id);
        expect(after.status).toBe('USED');
      } else {
        expect(after.userId).toBe(B.id);
        expect(after.status).toBe('VALID');
        expect(after.entryCount).toBe(0);
        expect(after.validationToken).not.toBe(t.validationToken);
      }
    }
  });

  it('12: iptal edilmiş aktarım kabul edilemez; tekrar eden iptal tutarlı', async () => {
    const { acceptTicketTransfer, cancelTicketTransfer } = await import('./ticket-transfers');
    const t = await ticketFor(A);
    const { transferId } = await startTransfer(t.id, A, B);
    // Alıcı iptal edemez
    expect(await errorCode(cancelTicketTransfer({ transferId, firebaseUid: B.firebaseUid }))).toBe('FORBIDDEN');
    await cancelTicketTransfer({ transferId, firebaseUid: A.firebaseUid });
    await cancelTicketTransfer({ transferId, firebaseUid: A.firebaseUid });
    expect(await errorCode(acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid }))).toBe('CANCELLED');
    const after = (await db.purchasedTicket.findUnique({ where: { id: t.id } }))!;
    expect(after.userId).toBe(A.id);
    expect(after.validationToken).toBe(t.validationToken);
    expect((await scan(t)).status).toBe('VALID');
    // İptal sonrası yeni aktarım başlatılabilir
    await expect(startTransfer(t.id, A, C)).resolves.toBeTruthy();
  });

  it('tamamlanmış aktarım gönderen tarafından geri alınamaz', async () => {
    const { acceptTicketTransfer, cancelTicketTransfer } = await import('./ticket-transfers');
    const t = await ticketFor(A);
    const { transferId } = await startTransfer(t.id, A, B);
    await acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid });
    expect(await errorCode(cancelTicketTransfer({ transferId, firebaseUid: A.firebaseUid }))).toBe('FORBIDDEN');
    expect((await db.ticketTransfer.findUnique({ where: { id: transferId } }))?.status).toBe('completed');
  });

  it('13: eşzamanlı iptal ve kabul tutarlıdır', async () => {
    const { acceptTicketTransfer, cancelTicketTransfer } = await import('./ticket-transfers');
    for (let i = 0; i < 6; i++) {
      const t = await ticketFor(A);
      const { transferId } = await startTransfer(t.id, A, B);
      const [c, a] = await Promise.allSettled([
        cancelTicketTransfer({ transferId, firebaseUid: A.firebaseUid }),
        acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid })
      ]);
      const status = (await db.ticketTransfer.findUnique({ where: { id: transferId } }))!.status;
      const owner = (await db.purchasedTicket.findUnique({ where: { id: t.id } }))!.userId;
      expect((c.status === 'fulfilled') !== (a.status === 'fulfilled')).toBe(true);
      if (a.status === 'fulfilled') {
        expect(status).toBe('completed');
        expect(owner).toBe(B.id);
      } else {
        expect(status).toBe('cancelled');
        expect(owner).toBe(A.id);
      }
    }
  });

  it('aynı bilet için iki bekleyen aktarım açılamaz (eşzamanlı başlatma)', async () => {
    const t = await ticketFor(A);
    const results = await Promise.allSettled([startTransfer(t.id, A, B), startTransfer(t.id, A, C)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.ticketTransfer.count({ where: { ticketId: t.id, status: 'pending' } })).toBe(1);
  });

  it('süresi dolmuş bekleyen aktarım kabul edilemez ve yenisini engellemez', async () => {
    const { acceptTicketTransfer } = await import('./ticket-transfers');
    const t = await ticketFor(A);
    const { transferId } = await startTransfer(t.id, A, B);
    await db.ticketTransfer.update({ where: { id: transferId }, data: { createdAt: new Date(Date.now() - 8 * 864e5) } });
    expect(await errorCode(acceptTicketTransfer({ transferId, firebaseUid: B.firebaseUid }))).toBe('EXPIRED');
    await expect(startTransfer(t.id, A, C)).resolves.toBeTruthy();
    expect((await db.ticketTransfer.findUnique({ where: { id: transferId } }))?.status).toBe('expired');
  });
});
