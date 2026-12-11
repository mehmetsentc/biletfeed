import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PILOT_MAX_TICKETS,
  evaluatePaidPilot,
  isTableOrBoxTicketName,
  PAID_PILOT_GENERIC_MESSAGE,
  paidPilotApplies,
  PaidPilotRejectedError,
  readPaidPilotConfig,
  type PaidPilotCheckoutInput,
  type PilotEventInput
} from './paid-pilot-policy';

const EV = 'aaaaaaaa-0000-4000-8000-000000000001';
const ORG = 'bbbbbbbb-0000-4000-8000-000000000001';
const TT = 'cccccccc-0000-4000-8000-000000000001';

const cfg = (env: Record<string, string> = {}) =>
  readPaidPilotConfig({ PAID_PILOT_EVENT_IDS: EV, ...env });

function ev(over: Partial<PilotEventInput> = {}): PilotEventInput {
  return {
    eventId: EV,
    organizerId: ORG,
    seatPlanRequiresSeats: false,
    campaignPricing: false,
    lines: [{ ticketTypeId: TT, quantity: 2 }],
    ticketTypes: [{ id: TT, name: 'Genel Giriş', type: 'general', seatsPerUnit: 1 }],
    ...over
  };
}

function input(over: Partial<PaidPilotCheckoutInput> = {}): PaidPilotCheckoutInput {
  return {
    kind: 'single',
    provider: 'iyzico',
    authenticated: true,
    couponCode: undefined,
    isProduction: true,
    events: [ev()],
    ...over
  };
}

const codes = (i: PaidPilotCheckoutInput, c = cfg()) => evaluatePaidPilot(i, c).map((r) => r.code);

describe('readPaidPilotConfig', () => {
  it('varsayılan: pilot açık, liste boş, üst sınır 4', () => {
    const c = readPaidPilotConfig({});
    expect(c.enabled).toBe(true);
    expect(c.eventIds.size).toBe(0);
    expect(c.organizerIds.size).toBe(0);
    expect(c.maxTicketsPerOrder).toBe(DEFAULT_PILOT_MAX_TICKETS);
    expect(DEFAULT_PILOT_MAX_TICKETS).toBe(4);
  });

  it('yalnız PAID_PILOT_MODE=off pilotu kapatır', () => {
    expect(readPaidPilotConfig({ PAID_PILOT_MODE: 'off' }).enabled).toBe(false);
    expect(readPaidPilotConfig({ PAID_PILOT_MODE: ' OFF ' }).enabled).toBe(false);
    for (const v of ['', 'on', 'false', '0', 'kapalı']) {
      expect(readPaidPilotConfig({ PAID_PILOT_MODE: v }).enabled).toBe(true);
    }
  });

  it('virgüllü id listeleri boşluk/büyük harf toleranslı', () => {
    const c = readPaidPilotConfig({ PAID_PILOT_EVENT_IDS: ` ${EV.toUpperCase()} , ,x `, PAID_PILOT_ORGANIZER_IDS: ORG });
    expect([...c.eventIds]).toEqual([EV, 'x']);
    expect([...c.organizerIds]).toEqual([ORG]);
  });

  it('geçersiz üst sınır varsayılana düşer', () => {
    for (const v of ['abc', '0', '-2', '2.5', '']) {
      expect(readPaidPilotConfig({ PAID_PILOT_MAX_TICKETS_PER_ORDER: v }).maxTicketsPerOrder).toBe(4);
    }
    expect(readPaidPilotConfig({ PAID_PILOT_MAX_TICKETS_PER_ORDER: '2' }).maxTicketsPerOrder).toBe(2);
  });
});

describe('paidPilotApplies', () => {
  it('pilot açıkken gerçek sağlayıcıya her zaman uygulanır', () => {
    expect(paidPilotApplies('iyzico', cfg(), {})).toBe(true);
    expect(paidPilotApplies('tosla', cfg(), {})).toBe(true);
  });
  it('mock: yalnız PAID_CHECKOUT_ENABLED=true iken (yerel geliştirme etkilenmez)', () => {
    expect(paidPilotApplies('mock', cfg(), {})).toBe(false);
    expect(paidPilotApplies('mock', cfg(), { PAID_CHECKOUT_ENABLED: 'true' })).toBe(true);
  });
  it('PAID_PILOT_MODE=off iken uygulanmaz', () => {
    expect(paidPilotApplies('iyzico', cfg({ PAID_PILOT_MODE: 'off' }), {})).toBe(false);
  });
});

describe('evaluatePaidPilot', () => {
  it('listede, giriş yapmış, iyzico, tekli, genel giriş, adet ≤ 4 → izinli', () => {
    expect(codes(input())).toEqual([]);
    expect(codes(input({ events: [ev({ lines: [{ ticketTypeId: TT, quantity: 4 }] })] }))).toEqual([]);
  });

  it('boş liste: hiçbir ücretli satış yok (fail-closed)', () => {
    expect(codes(input(), readPaidPilotConfig({}))).toContain('not_allowlisted');
  });

  it('listede olmayan etkinlik reddedilir', () => {
    expect(codes(input(), cfg({ PAID_PILOT_EVENT_IDS: 'baska-id' }))).toContain('not_allowlisted');
  });

  it('organizatör listesi doluysa organizatör listede olmalı', () => {
    expect(codes(input(), cfg({ PAID_PILOT_ORGANIZER_IDS: ORG }))).toEqual([]);
    expect(codes(input(), cfg({ PAID_PILOT_ORGANIZER_IDS: 'baska' }))).toContain('organizer_not_allowlisted');
  });

  it('misafir reddedilir', () => {
    expect(codes(input({ authenticated: false }))).toEqual(['guest']);
  });

  it('yalnız iyzico; mock yalnız production dışı', () => {
    for (const p of ['tosla', 'paytr', 'stripe', 'free'] as const) {
      expect(codes(input({ provider: p }))).toContain('provider');
    }
    expect(codes(input({ provider: 'mock', isProduction: true }))).toContain('provider');
    expect(codes(input({ provider: 'mock', isProduction: false }))).toEqual([]);
  });

  it('ücretli sepet (tek etkinlik olsa da) ve çoklu etkinlik reddedilir', () => {
    expect(codes(input({ kind: 'cart' }))).toContain('cart');
    expect(codes(input({ events: [ev(), ev()] }))).toContain('cart');
  });

  it('kupon ve kampanya (yüzde/BOGO) fiyatı reddedilir', () => {
    expect(codes(input({ couponCode: 'INDIRIM10' }))).toEqual(['coupon']);
    expect(codes(input({ events: [ev({ campaignPricing: true })] }))).toEqual(['campaign']);
  });

  it('koltuk haritalı etkinlik veya koltuk seçimi reddedilir', () => {
    expect(codes(input({ events: [ev({ seatPlanRequiresSeats: true })] }))).toContain('seated');
    expect(
      codes(input({ events: [ev({ lines: [{ ticketTypeId: TT, quantity: 1, seatUnitIds: ['A1'] }] })] }))
    ).toContain('seated');
  });

  it('kombine, masa/loca paketi ve standart dışı bilet türleri reddedilir', () => {
    const bad = [
      { name: 'Kombine 3 Gün', type: 'general', seatsPerUnit: 1 },
      { name: 'Combo Pass', type: 'general', seatsPerUnit: 1 },
      { name: 'VIP Masa (4 kişi)', type: 'vip', seatsPerUnit: 4 },
      { name: 'Loca A', type: 'vip', seatsPerUnit: 1 },
      { name: 'Genel', type: 'general', seatsPerUnit: 2 },
      { name: 'Basın', type: 'media', seatsPerUnit: 1 },
      { name: 'Personel', type: 'staff', seatsPerUnit: 1 },
      { name: 'Sponsor', type: 'sponsor', seatsPerUnit: 1 },
      { name: 'Davetli', type: 'invitation', seatsPerUnit: 1 },
      { name: 'Backstage', type: 'backstage', seatsPerUnit: 1 }
    ];
    for (const t of bad) {
      expect(codes(input({ events: [ev({ ticketTypes: [{ id: TT, ...t }] })] }))).toContain('ticket_kind');
    }
    for (const t of [
      { name: 'Erken Kayıt', type: 'early_bird' },
      { name: 'Öğrenci', type: 'student' },
      { name: 'VIP Ayakta', type: 'vip' }
    ]) {
      expect(codes(input({ events: [ev({ ticketTypes: [{ id: TT, seatsPerUnit: 1, ...t }] })] }))).toEqual([]);
    }
  });

  it('adet üst sınırı (varsayılan 4, env ile değişir)', () => {
    const five = input({ events: [ev({ lines: [{ ticketTypeId: TT, quantity: 5 }] })] });
    expect(codes(five)).toEqual(['quantity']);
    expect(codes(five, cfg({ PAID_PILOT_MAX_TICKETS_PER_ORDER: '6' }))).toEqual([]);
    expect(codes(input(), cfg({ PAID_PILOT_MAX_TICKETS_PER_ORDER: '1' }))).toEqual(['quantity']);
  });
});

describe('isTableOrBoxTicketName', () => {
  it('masa/loca adlarını tanır, genel girişi tanımaz', () => {
    expect(isTableOrBoxTicketName('VIP MASA 4 Kişilik')).toBe(true);
    expect(isTableOrBoxTicketName('Loca B')).toBe(true);
    expect(isTableOrBoxTicketName('Table for 6')).toBe(true);
    expect(isTableOrBoxTicketName('Genel Giriş')).toBe(false);
    expect(isTableOrBoxTicketName('Masal Gecesi Genel')).toBe(false);
  });
});

describe('PaidPilotRejectedError', () => {
  it('müşteri mesajı iç veri (id/organizatör) içermez', () => {
    const c = cfg();
    const err = new PaidPilotRejectedError(evaluatePaidPilot(input(), readPaidPilotConfig({})), c);
    expect(err.message).toBe(PAID_PILOT_GENERIC_MESSAGE);
    expect(err.message).not.toContain(EV);
    expect(err.reasons.join(' ')).toContain(EV);
  });

  it('anlaşılır durumlar için özel Türkçe mesaj', () => {
    const c = cfg();
    expect(new PaidPilotRejectedError(evaluatePaidPilot(input({ authenticated: false }), c), c).message).toMatch(/giriş yapın/);
    expect(new PaidPilotRejectedError(evaluatePaidPilot(input({ kind: 'cart' }), c), c).message).toMatch(/tek etkinlik/);
    const five = input({ events: [ev({ lines: [{ ticketTypeId: TT, quantity: 5 }] })] });
    expect(new PaidPilotRejectedError(evaluatePaidPilot(five, c), c).message).toMatch(/en fazla 4/);
  });
});
