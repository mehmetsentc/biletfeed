import { describe, expect, it } from 'vitest';
import {
  evaluatePaidEventReadiness,
  PAID_CHECKOUT_NOT_READY_MESSAGE,
  PaidCheckoutNotReadyError,
  remainingTicketCapacity,
  type PaidCheckoutEventSnapshot,
  type PaidCheckoutTicketSnapshot
} from './paid-checkout-guard';

const NOW = new Date('2026-12-11T10:00:00Z');
const DAY = 864e5;

function ticket(over: Partial<PaidCheckoutTicketSnapshot> = {}): PaidCheckoutTicketSnapshot {
  return {
    id: 't1',
    eventId: 'e1',
    name: 'Genel Giriş',
    type: 'general',
    status: 'active',
    deletedAt: null,
    invitationOnly: false,
    price: 250,
    capacity: 100,
    quantity: 100,
    sold: 0,
    seatsPerUnit: 1,
    saleStartDate: new Date(NOW.getTime() - DAY),
    saleEndDate: new Date(NOW.getTime() + 5 * DAY),
    ...over
  };
}

function event(over: Partial<PaidCheckoutEventSnapshot> = {}, tt = [ticket()]): PaidCheckoutEventSnapshot {
  return {
    id: 'e1',
    status: 'published',
    deletedAt: null,
    listingType: 'internal',
    isFree: false,
    startDate: new Date(NOW.getTime() + 7 * DAY),
    endDate: new Date(NOW.getTime() + 7 * DAY + 3 * 36e5),
    organizerId: 'o1',
    organizer: {
      status: 'approved',
      verified: true,
      deletedAt: null,
      billingProfiles: [
        {
          iban: 'TR33 0006 1005 1978 6457 8413 26',
          companyLegalName: 'Örnek Organizasyon Ltd.',
          taxOffice: 'Kadıköy',
          taxNumber: '1234567890',
          invoiceAddress: 'Test Mah. 1, İstanbul'
        }
      ]
    },
    ticketTypes: tt,
    ...over
  };
}

const line = (quantity = 1, ticketTypeId = 't1') => [{ ticketTypeId, quantity }];

describe('evaluatePaidEventReadiness', () => {
  it('hazır organizatör + yayında etkinlik + açık satış → gerekçe yok', () => {
    expect(evaluatePaidEventReadiness(event(), line(2), NOW)).toEqual([]);
  });

  it('etkinlik yoksa reddeder', () => {
    expect(evaluatePaidEventReadiness(null, line(), NOW)).not.toEqual([]);
  });

  it('askıya alınmış organizatör reddedilir', () => {
    const e = event({ organizer: { ...event().organizer!, status: 'suspended' } });
    expect(evaluatePaidEventReadiness(e, line(), NOW).join(' ')).toMatch(/askıya/);
  });

  it('onay bekleyen / doğrulanmamış / silinmiş organizatör reddedilir', () => {
    expect(evaluatePaidEventReadiness(event({ organizer: { ...event().organizer!, status: 'pending' } }), line(), NOW)).not.toEqual([]);
    expect(evaluatePaidEventReadiness(event({ organizer: { ...event().organizer!, verified: false } }), line(), NOW)).not.toEqual([]);
    expect(evaluatePaidEventReadiness(event({ organizer: { ...event().organizer!, deletedAt: NOW } }), line(), NOW)).not.toEqual([]);
    expect(evaluatePaidEventReadiness(event({ organizer: null }), line(), NOW)).not.toEqual([]);
  });

  it('eksik fatura profili (IBAN/VKN/unvan) reddedilir', () => {
    const base = event().organizer!.billingProfiles[0]!;
    for (const bad of [
      { iban: 'TR12' },
      { taxNumber: 'abc' },
      { companyLegalName: '' },
      { taxOffice: '' },
      { invoiceAddress: '' }
    ]) {
      const e = event({ organizer: { ...event().organizer!, billingProfiles: [{ ...base, ...bad }] } });
      expect(evaluatePaidEventReadiness(e, line(), NOW).join(' ')).toMatch(/fatura\/IBAN/);
    }
    const none = event({ organizer: { ...event().organizer!, billingProfiles: [] } });
    expect(evaluatePaidEventReadiness(none, line(), NOW)).not.toEqual([]);
  });

  it('yayında olmayan / silinmiş / harici / bitmiş etkinlik reddedilir', () => {
    expect(evaluatePaidEventReadiness(event({ status: 'draft' }), line(), NOW)).not.toEqual([]);
    expect(evaluatePaidEventReadiness(event({ status: 'cancelled' }), line(), NOW)).not.toEqual([]);
    expect(evaluatePaidEventReadiness(event({ deletedAt: NOW }), line(), NOW)).not.toEqual([]);
    expect(evaluatePaidEventReadiness(event({ listingType: 'external' }), line(), NOW)).not.toEqual([]);
    expect(
      evaluatePaidEventReadiness(
        event({ startDate: new Date(NOW.getTime() - 2 * DAY), endDate: new Date(NOW.getTime() - DAY) }),
        line(),
        NOW
      )
    ).not.toEqual([]);
  });

  it('bilet türü: pasif, silinmiş, davetiye, 0₺, başka etkinliğe ait reddedilir', () => {
    for (const over of [
      { status: 'paused' },
      { status: 'sold_out' },
      { deletedAt: NOW },
      { invitationOnly: true },
      { type: 'invitation' },
      { price: 0 },
      { eventId: 'baska' }
    ]) {
      expect(evaluatePaidEventReadiness(event({}, [ticket(over)]), line(), NOW)).not.toEqual([]);
    }
    expect(evaluatePaidEventReadiness(event(), line(1, 'yok'), NOW)).not.toEqual([]);
  });

  it('satış penceresi dışı reddedilir', () => {
    const notStarted = ticket({ saleStartDate: new Date(NOW.getTime() + DAY) });
    const ended = ticket({ saleEndDate: new Date(NOW.getTime() - 1000) });
    expect(evaluatePaidEventReadiness(event({}, [notStarted]), line(), NOW).join(' ')).toMatch(/başlamadı/);
    expect(evaluatePaidEventReadiness(event({}, [ended]), line(), NOW).join(' ')).toMatch(/kapandı/);
  });

  it('gerçek kalan kapasite aşılırsa reddedilir; aynı türün satırları toplanır', () => {
    const t = ticket({ capacity: 10, quantity: 10, sold: 8 });
    expect(evaluatePaidEventReadiness(event({}, [t]), line(2), NOW)).toEqual([]);
    expect(evaluatePaidEventReadiness(event({}, [t]), line(3), NOW).join(' ')).toMatch(/kapasite/);
    expect(
      evaluatePaidEventReadiness(event({}, [t]), [...line(2), ...line(1)], NOW).join(' ')
    ).toMatch(/kapasite/);
  });

  it('geçersiz adet ve boş satır reddedilir', () => {
    expect(evaluatePaidEventReadiness(event(), line(0), NOW)).not.toEqual([]);
    expect(evaluatePaidEventReadiness(event(), [], NOW)).not.toEqual([]);
  });
});

describe('remainingTicketCapacity', () => {
  it('kapasite ve kontenjanın küçüğünü kullanır', () => {
    expect(remainingTicketCapacity({ capacity: 10, quantity: 6, sold: 2 })).toBe(4);
    expect(remainingTicketCapacity({ capacity: 5, quantity: 0, sold: 2 })).toBe(3);
    expect(remainingTicketCapacity({ capacity: 5, quantity: 5, sold: 9 })).toBe(0);
  });
});

describe('PaidCheckoutNotReadyError', () => {
  it('müşteriye genel Türkçe mesaj; iç gerekçeler ayrı alanda', () => {
    const err = new PaidCheckoutNotReadyError(['organizatör askıya alınmış']);
    expect(err.message).toBe(PAID_CHECKOUT_NOT_READY_MESSAGE);
    expect(err.message).not.toMatch(/askıya|IBAN|organizatör/);
    expect(err.reasons).toEqual(['organizatör askıya alınmış']);
  });
});
