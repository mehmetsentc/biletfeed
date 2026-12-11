import type { PaymentProviderName } from '@/lib/payments/types';
import { isComboTicketName } from '@/lib/tickets/purchase-types';

/**
 * Ücretli satış pilot politikası (2026-12-11) — sunucu tarafında, fail-closed.
 *
 * `PAID_CHECKOUT_ENABLED=true` ile kilit açıldığında ücretli ödeme ayrıca bu
 * politikadan geçmelidir. Buton gizlemek yeterli değildir; kurallar
 * createCheckout/createCartCheckout içinde, sipariş/koltuk/fatura yazımından
 * önce uygulanır.
 *
 * Env:
 * - `PAID_PILOT_MODE`: yalnız `off` pilotu kapatır (tam kurallar: kilit +
 *   hazırlık + sağlayıcı). Tanımsız/başka değer = pilot AÇIK.
 * - `PAID_PILOT_EVENT_IDS`: virgüllü etkinlik id listesi. Boş/tanımsız =
 *   hiçbir ücretli satış yok.
 * - `PAID_PILOT_ORGANIZER_IDS`: isteğe bağlı; doluysa organizatör listede olmalı.
 * - `PAID_PILOT_MAX_TICKETS_PER_ORDER`: varsayılan 4 (geçersiz değer = 4).
 *
 * Pilot kuralları: giriş yapmış kullanıcı (misafir yok); yalnız iyzico
 * (mock yalnız production dışı testte); yalnız tekli etkinlik ödemesi (ücretli
 * sepet reddedilir); kupon/BOGO/kampanya fiyatı yok; yalnız genel giriş
 * standart bilet (koltuk haritası, kombine, masa/loca paketi ve davetiye/
 * personel türleri yok); adet ≤ üst sınır.
 *
 * Etkilemedikleri: ücretsiz etkinlik, harici bağlantı, mevcut biletler,
 * transfer, QR girişi ve başlamış ödemelerin callback'i.
 */

export const DEFAULT_PILOT_MAX_TICKETS = 4;

export type PaidPilotConfig = {
  enabled: boolean;
  eventIds: ReadonlySet<string>;
  organizerIds: ReadonlySet<string>;
  maxTicketsPerOrder: number;
};

type Env = Record<string, string | undefined>;

function parseIdList(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0)
  );
}

export function readPaidPilotConfig(env: Env = process.env): PaidPilotConfig {
  const mode = env.PAID_PILOT_MODE?.trim().toLowerCase();
  const rawMax = env.PAID_PILOT_MAX_TICKETS_PER_ORDER?.trim();
  const parsedMax = rawMax && /^\d+$/.test(rawMax) ? Number(rawMax) : NaN;
  return {
    enabled: mode !== 'off',
    eventIds: parseIdList(env.PAID_PILOT_EVENT_IDS),
    organizerIds: parseIdList(env.PAID_PILOT_ORGANIZER_IDS),
    maxTicketsPerOrder:
      Number.isInteger(parsedMax) && parsedMax >= 1 ? parsedMax : DEFAULT_PILOT_MAX_TICKETS
  };
}

/**
 * Pilot hangi ödemelere uygulanır? Pilot açıkken: gerçek sağlayıcıyla her
 * ücretli ödeme (kilit zaten PAID_CHECKOUT_ENABLED=true ister) ve mock ile
 * `PAID_CHECKOUT_ENABLED=true` verilmiş ödeme (entegrasyon testi). Mock +
 * kilit değişkeni tanımsız (yerel geliştirme) pilot dışıdır.
 */
export function paidPilotApplies(
  provider: PaymentProviderName,
  config: PaidPilotConfig,
  env: Env = process.env
): boolean {
  if (!config.enabled) return false;
  if (provider !== 'mock' && provider !== 'free') return true;
  return env.PAID_CHECKOUT_ENABLED?.trim() === 'true';
}

/** Pilotta satılabilen standart bilet türleri (TicketTypeEnum). */
const PILOT_STANDARD_TICKET_TYPES = new Set(['general', 'early_bird', 'student', 'vip', 'custom']);

function normalizeName(name: string): string {
  return name
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i');
}

/** Masa / loca / bölüm paketi adları. */
export function isTableOrBoxTicketName(name: string): boolean {
  return /\b(masa|masasi|loca|locasi|table|box|lodge|bolum paketi)\b/.test(normalizeName(name));
}

export type PilotTicketType = {
  id: string;
  name: string;
  type: string;
  seatsPerUnit: number;
};

export type PilotEventInput = {
  eventId: string;
  organizerId: string;
  /** Mekânın koltuk haritası koltuk ataması gerektiriyor mu? */
  seatPlanRequiresSeats: boolean;
  /** Satırlardan herhangi birine canlı kampanya (yüzde / BOGO) uygulanıyor mu? */
  campaignPricing: boolean;
  lines: Array<{ ticketTypeId: string; quantity: number; seatUnitIds?: string[] }>;
  ticketTypes: PilotTicketType[];
};

export type PaidPilotCheckoutInput = {
  kind: 'single' | 'cart';
  provider: PaymentProviderName;
  authenticated: boolean;
  couponCode?: string | null;
  isProduction: boolean;
  events: PilotEventInput[];
};

export type PilotRejectionCode =
  | 'guest'
  | 'provider'
  | 'cart'
  | 'coupon'
  | 'campaign'
  | 'not_allowlisted'
  | 'organizer_not_allowlisted'
  | 'seated'
  | 'ticket_kind'
  | 'quantity';

export type PilotRejection = { code: PilotRejectionCode; detail: string };

/** Saf değerlendirme: boş dizi = izinli. */
export function evaluatePaidPilot(
  input: PaidPilotCheckoutInput,
  config: PaidPilotConfig
): PilotRejection[] {
  const out: PilotRejection[] = [];
  if (!input.authenticated) out.push({ code: 'guest', detail: 'misafir ödeme' });

  const providerOk =
    input.provider === 'iyzico' || (input.provider === 'mock' && !input.isProduction);
  if (!providerOk) out.push({ code: 'provider', detail: `sağlayıcı ${input.provider}` });

  if (input.kind !== 'single' || input.events.length !== 1) {
    out.push({ code: 'cart', detail: `ücretli sepet (${input.events.length} etkinlik)` });
  }
  if (input.couponCode?.trim()) out.push({ code: 'coupon', detail: 'kupon' });

  let totalQty = 0;
  for (const ev of input.events) {
    if (!config.eventIds.has(ev.eventId.toLowerCase())) {
      out.push({ code: 'not_allowlisted', detail: `etkinlik pilot listesinde değil (${ev.eventId})` });
    }
    if (config.organizerIds.size > 0 && !config.organizerIds.has(ev.organizerId.toLowerCase())) {
      out.push({ code: 'organizer_not_allowlisted', detail: `organizatör pilot listesinde değil (${ev.organizerId})` });
    }
    if (ev.campaignPricing) out.push({ code: 'campaign', detail: `kampanya fiyatı (${ev.eventId})` });
    if (ev.seatPlanRequiresSeats || ev.lines.some((l) => (l.seatUnitIds?.length ?? 0) > 0)) {
      out.push({ code: 'seated', detail: `koltuklu satış (${ev.eventId})` });
    }
    for (const line of ev.lines) {
      totalQty += line.quantity;
      const tt = ev.ticketTypes.find((t) => t.id === line.ticketTypeId);
      if (!tt) {
        out.push({ code: 'ticket_kind', detail: `bilet türü bulunamadı (${line.ticketTypeId})` });
        continue;
      }
      if (
        !PILOT_STANDARD_TICKET_TYPES.has(tt.type) ||
        (tt.seatsPerUnit ?? 1) > 1 ||
        isComboTicketName(tt.name) ||
        isTableOrBoxTicketName(tt.name)
      ) {
        out.push({ code: 'ticket_kind', detail: `standart genel giriş değil (${tt.id})` });
      }
    }
  }
  if (totalQty > config.maxTicketsPerOrder) {
    out.push({ code: 'quantity', detail: `adet ${totalQty} > ${config.maxTicketsPerOrder}` });
  }
  return out;
}

export const PAID_PILOT_GENERIC_MESSAGE =
  'Bu bilet şu anda online ödeme ile satın alınamıyor. Lütfen daha sonra tekrar deneyin.';

/** Müşteri mesajı: iç veri (id, organizatör) içermez. */
export function pilotPublicMessage(rejections: PilotRejection[], config: PaidPilotConfig): string {
  const codes = new Set(rejections.map((r) => r.code));
  if (codes.has('guest')) return 'Ücretli bilet satın almak için lütfen giriş yapın.';
  if (codes.has('cart')) {
    return 'Ücretli biletler şu anda yalnızca etkinlik sayfasından tek etkinlik olarak satın alınabilir.';
  }
  if (codes.has('coupon') && codes.size === 1) {
    return 'Bu etkinlikte şu anda kupon kullanılamıyor.';
  }
  if (codes.has('quantity') && codes.size === 1) {
    return `Tek siparişte en fazla ${config.maxTicketsPerOrder} bilet alınabilir.`;
  }
  return PAID_PILOT_GENERIC_MESSAGE;
}

export class PaidPilotRejectedError extends Error {
  readonly reasons: string[];
  readonly codes: PilotRejectionCode[];
  constructor(rejections: PilotRejection[], config: PaidPilotConfig) {
    super(pilotPublicMessage(rejections, config));
    this.name = 'PaidPilotRejectedError';
    this.reasons = rejections.map((r) => r.detail);
    this.codes = rejections.map((r) => r.code);
  }
}
