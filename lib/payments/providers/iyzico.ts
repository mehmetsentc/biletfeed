import Iyzipay from 'iyzipay';
import { assertPaymentCallAllowed } from '@/lib/runtime/deployment-env';
import { prisma } from '@/lib/db/prisma';
import {
  getIyzicoBaseUrl,
  isIyzicoConfigured
} from '@/lib/payments/config';
import { cacheIyzicoCheckout } from '@/lib/payments/iyzico-checkout-cache';
import {
  PaymentNotConfiguredError,
  type PaymentInitInput,
  type PaymentInitResult,
  type PaymentProvider,
  type PaymentVerifyResult
} from '@/lib/payments/types';

/** Checkout TCKN toplamadığı için İyzico zorunlu alan placeholder */
const DEFAULT_IDENTITY = '11111111111';
const DEFAULT_ADDRESS = 'Türkiye';
const DEFAULT_CITY = 'Istanbul';
const DEFAULT_COUNTRY = 'Turkey';
const DEFAULT_PHONE = '+905000000000';

type IyzipayClient = InstanceType<typeof Iyzipay>;

function createClient(): IyzipayClient {
  // Canlı anahtarların ağa çıktığı tek nokta: production dışında yalnızca sandbox.
  assertPaymentCallAllowed('iyzico', getIyzicoBaseUrl());
  return new Iyzipay({
    apiKey: process.env.IYZICO_API_KEY!.trim(),
    secretKey: process.env.IYZICO_SECRET_KEY!.trim(),
    uri: getIyzicoBaseUrl()
  });
}

function formatPrice(amount: number): string {
  return (Math.round(amount * 100) / 100).toFixed(2);
}

function splitName(fullName: string | undefined): {
  name: string;
  surname: string;
} {
  const trimmed = (fullName ?? '').trim();
  if (!trimmed) return { name: 'Musteri', surname: 'BiletFeed' };
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return { name: parts[0]!, surname: 'BiletFeed' };
  return {
    name: parts[0]!,
    surname: parts.slice(1).join(' ')
  };
}

function normalizePhone(phone: string | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length >= 10) {
    if (digits.startsWith('90')) return `+${digits}`;
    if (digits.startsWith('0')) return `+9${digits}`;
    return `+90${digits}`;
  }
  return DEFAULT_PHONE;
}

function promisifyCreate(
  client: IyzipayClient,
  request: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    client.checkoutFormInitialize.create(
      request as never,
      ((err: Error, result: unknown) => {
        if (err) reject(err);
        else resolve((result ?? {}) as Record<string, unknown>);
      }) as never
    );
  });
}

function promisifyRetrieve(
  client: IyzipayClient,
  request: { locale: string; conversationId?: string; token: string }
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    client.checkoutForm.retrieve(
      request as never,
      ((err: Error, result: unknown) => {
        if (err) reject(err);
        else resolve((result ?? {}) as Record<string, unknown>);
      }) as never
    );
  });
}

function promisifyRefund(
  client: IyzipayClient,
  request: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    client.refund.create(
      request as never,
      ((err: Error, result: unknown) => {
        if (err) reject(err);
        else resolve((result ?? {}) as Record<string, unknown>);
      }) as never
    );
  });
}

async function parseFormToken(request: Request): Promise<string | null> {
  const contentType = request.headers.get('content-type') ?? '';
  if (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  ) {
    const form = await request.formData();
    const token = form.get('token');
    return typeof token === 'string' && token.trim() ? token.trim() : null;
  }
  try {
    const json = (await request.json()) as { token?: unknown };
    return typeof json.token === 'string' && json.token.trim()
      ? json.token.trim()
      : null;
  } catch {
    return null;
  }
}

export function buildIyzicoCheckoutRequest(
  input: PaymentInitInput
): Record<string, unknown> {
  const { name, surname } = splitName(input.buyer.name);
  const contactName = `${name} ${surname}`.trim();
  const price = formatPrice(input.amount);

  const basketItems = input.items.map((item) => {
    const lineTotal = formatPrice(item.price * item.quantity);
    return {
      id: item.id.slice(0, 64),
      name: item.name.slice(0, 200) || input.eventTitle.slice(0, 200),
      category1: 'Etkinlik',
      itemType: Iyzipay.BASKET_ITEM_TYPE.VIRTUAL,
      price: lineTotal
    };
  });

  // İyzico: basketItems fiyat toplamı === price
  const itemsSum = basketItems.reduce((s, i) => s + Number(i.price), 0);
  if (Math.abs(itemsSum - Number(price)) > 0.009 && basketItems.length > 0) {
    const last = basketItems[basketItems.length - 1]!;
    const adj =
      Math.round((Number(price) - (itemsSum - Number(last.price))) * 100) /
      100;
    last.price = formatPrice(adj);
  }

  if (basketItems.length === 0) {
    basketItems.push({
      id: input.orderId.slice(0, 64),
      name: input.eventTitle.slice(0, 200) || 'Bilet',
      category1: 'Etkinlik',
      itemType: Iyzipay.BASKET_ITEM_TYPE.VIRTUAL,
      price
    });
  }

  const address = {
    contactName,
    city: DEFAULT_CITY,
    country: DEFAULT_COUNTRY,
    address: DEFAULT_ADDRESS,
    zipCode: '34000'
  };

  return {
    locale: Iyzipay.LOCALE.TR,
    conversationId: input.orderId,
    price,
    paidPrice: price,
    currency: Iyzipay.CURRENCY.TRY,
    basketId: input.orderId,
    paymentGroup: Iyzipay.PAYMENT_GROUP.PRODUCT,
    callbackUrl: input.callbackUrl,
    // Yalnızca peşin. [1,2,3,6,9] İyzico formunda aynı anda birden fazla
    // “çekim / taksit” seçeneği açıyordu (tek çekim + 2/3/6/9 taksit).
    enabledInstallments: [1],
    buyer: {
      id: input.buyer.id.slice(0, 64),
      name,
      surname,
      gsmNumber: normalizePhone(input.buyer.phone),
      email: input.buyer.email,
      identityNumber: DEFAULT_IDENTITY,
      registrationAddress: DEFAULT_ADDRESS,
      city: DEFAULT_CITY,
      country: DEFAULT_COUNTRY,
      zipCode: '34000'
    },
    billingAddress: address,
    shippingAddress: address,
    basketItems
  };
}

export function mapIyzicoRetrieveToVerify(
  result: Record<string, unknown>,
  fallbackOrderId?: string
): PaymentVerifyResult {
  const conversationId =
    typeof result.conversationId === 'string'
      ? result.conversationId
      : typeof result.basketId === 'string'
        ? result.basketId
        : fallbackOrderId ?? '';

  const paymentId =
    result.paymentId != null ? String(result.paymentId) : '';

  const apiOk = String(result.status ?? '').toLowerCase() === 'success';
  const paymentStatus = String(result.paymentStatus ?? '').toUpperCase();
  const fraudStatus = Number(result.fraudStatus ?? 1);

  const paid =
    apiOk && paymentStatus === 'SUCCESS' && fraudStatus !== -1;

  const amountRaw = result.paidPrice ?? result.price;
  const amount =
    amountRaw != null && Number.isFinite(Number(amountRaw))
      ? Number(amountRaw)
      : undefined;

  return {
    valid: Boolean(conversationId) && (paid || paymentStatus === 'FAILURE'),
    orderId: conversationId,
    providerPaymentId: paymentId || `iyzico:${conversationId}`,
    status: paid ? 'paid' : 'failed',
    amount,
    currency:
      typeof result.currency === 'string' ? result.currency : 'TRY'
  };
}

/** iyzico tutarını (string/number) kuruşa çevirir; geçersizse null. */
export function toMinorUnits(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

function minorToPrice(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** `IYZICO_V1_REFUND_ENABLED=true` olmadıkça kart iadesi gönderilmez (varsayılan kapalı). */
export function isIyzicoV1RefundEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.IYZICO_V1_REFUND_ENABLED?.trim() === 'true';
}

function promisifyPaymentDetails(
  client: IyzipayClient,
  request: { locale: string; paymentConversationId: string },
  timeoutMs = 15_000
): Promise<Record<string, unknown>> {
  const resource = (client as unknown as {
    reportingTransactionDetails: {
      retrieve: (r: unknown, cb: (e: Error | null, r: unknown) => void) => void;
    };
  }).reportingTransactionDetails;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('reporting_timeout')), timeoutMs);
    resource.retrieve(request, (err, result) => {
      clearTimeout(timer);
      if (err) reject(err);
      else resolve((result ?? {}) as Record<string, unknown>);
    });
  });
}

function isEmptyOrMissingArray(v: unknown): boolean {
  return v === undefined || v === null || (Array.isArray(v) && v.length === 0);
}

/**
 * Sağlayıcı tarafı iade/iptal geçmişi (iyzico panelinden yapılmış olanlar dahil).
 * Resmi doküman (Raporlama → GET /v2/reporting/payment/details):
 * `payments[].paymentRefundStatus` ∈ NOT_REFUNDED | PARTIALLY_REFUNDED |
 * TOTALLY_REFUNDED, `payments[].cancels[]`, `itemTransactions[].refunds[]`.
 * Yalnızca KANITLANMIŞ temiz geçmişte izin verilir; alan yoksa, şekil farklıysa,
 * ödeme bulunamazsa veya aynı sipariş için ikinci başarılı ödeme varsa → ret.
 */
export function checkIyzicoProviderRefundHistory(
  details: Record<string, unknown>,
  input: { paymentId: string; paymentTransactionId: string }
): { ok: true } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (String(details.status ?? '').toLowerCase() !== 'success') {
    return fail('iyzico raporlama sorgusu başarısız; iade geçmişi doğrulanamadı');
  }
  const payments = Array.isArray(details.payments)
    ? (details.payments as Array<Record<string, unknown>>)
    : null;
  if (!payments) return fail('iyzico raporlama yanıtı beklenen yapıda değil; iade geçmişi doğrulanamadı');
  const successful = payments.filter((p) => String(p.paymentStatus ?? '') === '1');
  const match = payments.filter((p) => String(p.paymentId ?? '') === input.paymentId);
  if (match.length !== 1) return fail('Ödeme iyzico raporlamasında bulunamadı; iade geçmişi doğrulanamadı');
  if (successful.some((p) => String(p.paymentId ?? '') !== input.paymentId)) {
    return fail('Bu sipariş için iyzico\'da birden fazla başarılı ödeme var; manuel inceleme gerekli');
  }
  const p = match[0]!;
  if (String(p.paymentStatus ?? '') !== '1') return fail('Ödeme iyzico raporlamasında başarılı görünmüyor');
  if (p.paymentRefundStatus !== 'NOT_REFUNDED') {
    return fail('iyzico\'da bu ödeme için daha önce iade kaydı var (panel dahil); manuel inceleme gerekli');
  }
  if (!isEmptyOrMissingArray(p.cancels)) {
    return fail('iyzico\'da bu ödeme için iptal kaydı var; manuel inceleme gerekli');
  }
  const items = Array.isArray(p.itemTransactions)
    ? (p.itemTransactions as Array<Record<string, unknown>>)
    : null;
  if (!items) return fail('iyzico raporlamasında ödeme kırılımı yok; iade geçmişi doğrulanamadı');
  const item = items.find((i) => String(i.paymentTransactionId ?? '') === input.paymentTransactionId);
  if (!item) return fail('Ödeme kırılımı iyzico raporlamasında bulunamadı');
  if (items.some((i) => !isEmptyOrMissingArray(i.refunds))) {
    return fail('iyzico\'da bu ödeme kırılımı için iade kaydı var; manuel inceleme gerekli');
  }
  return { ok: true };
}

export type IyzicoV1RefundPlan =
  | { ok: true; paymentTransactionId: string; price: string; amountMinor: number }
  | { ok: false; blockFallback: boolean; error: string };

/**
 * Refund V1 (`/payment/refund`) için güvenli kalem seçimi.
 * Resmi doküman: V1 iade `paymentTransactionId` ister; kırılımlar CheckoutForm
 * sonucu `itemTransactions[]` alanındadır (eski kod `paymentItems` okuyordu → hiç
 * bulunamıyordu). Yalnızca TEK kalemli, başarılı, aynı paymentId'ye ait, TRY ve
 * kalem tutarını aşmayan iadeye izin verilir; diğer her durumda istek gönderilmez.
 */
export function planIyzicoV1Refund(
  retrieved: Record<string, unknown>,
  input: { paymentId: string; amount: number }
): IyzicoV1RefundPlan {
  const reject = (error: string, blockFallback = true): IyzicoV1RefundPlan => ({
    ok: false,
    blockFallback,
    error
  });
  if (String(retrieved.status ?? '').toLowerCase() !== 'success') {
    return reject('İyzico ödeme sorgusu başarısız; iade gönderilmedi', false);
  }
  if (String(retrieved.paymentStatus ?? '').toUpperCase() !== 'SUCCESS') {
    return reject('Ödeme sağlayıcıda başarılı görünmüyor; iade gönderilmedi');
  }
  if (String(retrieved.paymentId ?? '') !== input.paymentId) {
    return reject('Ödeme kimliği uyuşmuyor (sipariş ↔ iyzico); manuel inceleme gerekli');
  }
  const currency = String(retrieved.currency ?? '').toUpperCase();
  if (currency !== 'TRY') {
    return reject('Para birimi TRY değil; manuel inceleme gerekli');
  }
  const items = retrieved.itemTransactions;
  if (!Array.isArray(items) || items.length === 0) {
    return reject('Ödeme kırılımı (itemTransactions) yok; iade gönderilmedi');
  }
  if (items.length !== 1) {
    // Çok kalemli iade (kalem başına ayrı istek) bu sürümde desteklenmiyor.
    return reject(
      'Çok kalemli ödeme: otomatik kart iadesi desteklenmiyor, manuel/banka iadesi kullanın',
      false
    );
  }
  const item = (items[0] ?? {}) as Record<string, unknown>;
  const txIdRaw = item.paymentTransactionId;
  const txId = txIdRaw === null || txIdRaw === undefined ? '' : String(txIdRaw).trim();
  if (!/^\d+$/.test(txId)) {
    return reject('paymentTransactionId bulunamadı; iade gönderilmedi');
  }
  const itemPaid = toMinorUnits(item.paidPrice);
  const totalPaid = toMinorUnits(retrieved.paidPrice);
  if (itemPaid === null || totalPaid === null || itemPaid !== totalPaid) {
    return reject('Kalem tutarı ödeme tutarıyla tutarlı değil; manuel inceleme gerekli');
  }
  const amountMinor = Math.round(input.amount * 100);
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
    return reject('Geçersiz iade tutarı');
  }
  if (amountMinor > itemPaid) {
    return reject('İade tutarı ödeme kalemi tutarını aşıyor; iade gönderilmedi');
  }
  return { ok: true, paymentTransactionId: txId, price: minorToPrice(amountMinor), amountMinor };
}

/**
 * Refund V1 yanıtı → sonuç. `success` ama kalem/tutar eşleşmiyorsa para geçmiş
 * olabilir → belirsiz (kilit korunur). Açık `failure` → kesin başarısız.
 */
export function mapIyzicoV1RefundResult(
  result: Record<string, unknown>,
  plan: { paymentTransactionId: string; amountMinor: number }
): { ok: boolean; providerRefundId?: string; error?: string; uncertain?: boolean } {
  const status = String(result.status ?? '').toLowerCase();
  if (status === 'failure') {
    const msg =
      typeof result.errorMessage === 'string' && result.errorMessage
        ? result.errorMessage
        : 'İyzico iade başarısız';
    return { ok: false, error: msg };
  }
  if (status !== 'success') {
    return {
      ok: false,
      uncertain: true,
      error: 'İyzico iade yanıtı çözümlenemedi; iyzico panelinden kontrol edin'
    };
  }
  const txOk =
    result.paymentTransactionId === undefined ||
    String(result.paymentTransactionId) === plan.paymentTransactionId;
  const priceMinor = toMinorUnits(result.price);
  const priceOk = priceMinor === null || priceMinor === plan.amountMinor;
  if (!txOk || !priceOk) {
    return {
      ok: false,
      uncertain: true,
      error: 'İyzico iade yanıtı istekle eşleşmiyor; iyzico panelinden kontrol edin'
    };
  }
  return {
    ok: true,
    providerRefundId: `iyzico-refund-tx:${plan.paymentTransactionId}`
  };
}

export const iyzicoPaymentProvider: PaymentProvider = {
  name: 'iyzico',

  isConfigured() {
    return isIyzicoConfigured();
  },

  async createCheckoutSession(
    input: PaymentInitInput
  ): Promise<PaymentInitResult> {
    if (!this.isConfigured()) {
      throw new PaymentNotConfiguredError('iyzico');
    }

    const client = createClient();
    const request = buildIyzicoCheckoutRequest(input);
    const result = await promisifyCreate(client, request);

    if (String(result.status ?? '').toLowerCase() !== 'success') {
      const msg =
        typeof result.errorMessage === 'string'
          ? result.errorMessage
          : 'İyzico checkout başlatılamadı';
      throw new Error(msg);
    }

    const token =
      typeof result.token === 'string' ? result.token.trim() : '';
    const paymentPageUrl =
      typeof result.paymentPageUrl === 'string'
        ? result.paymentPageUrl.trim()
        : '';
    const checkoutFormContent =
      typeof result.checkoutFormContent === 'string'
        ? result.checkoutFormContent.trim()
        : undefined;

    if (!token || !paymentPageUrl) {
      throw new Error('İyzico yanıtında token veya paymentPageUrl yok');
    }

    await cacheIyzicoCheckout(input.orderId, {
      token,
      paymentPageUrl,
      checkoutFormContent
    });

    return {
      provider: 'iyzico',
      sessionId: token,
      checkoutUrl: paymentPageUrl,
      checkoutFormContent
    };
  },

  async verifyCallback(request: Request): Promise<PaymentVerifyResult> {
    if (!this.isConfigured()) {
      throw new PaymentNotConfiguredError('iyzico');
    }

    const token = await parseFormToken(request);
    if (!token) {
      return {
        valid: false,
        orderId: '',
        providerPaymentId: '',
        status: 'failed'
      };
    }

    const client = createClient();
    const result = await promisifyRetrieve(client, {
      locale: Iyzipay.LOCALE.TR,
      token
    });

    const preliminary = mapIyzicoRetrieveToVerify(result);
    if (preliminary.orderId) return preliminary;

    const order = await prisma.order.findFirst({
      where: { paymentSessionId: token },
      select: { id: true }
    });
    return mapIyzicoRetrieveToVerify(result, order?.id);
  },

  async refundPayment(input) {
    if (!this.isConfigured()) {
      throw new PaymentNotConfiguredError('iyzico');
    }

    // Kart iadesi gönderimi sandbox doğrulamasına kadar kapalıdır (kullanıcı kararı
    // 2026-12-08). Kapalıyken istek gönderilmez; mevcut banka iadesi akışı kullanılır.
    if (!isIyzicoV1RefundEnabled()) {
      return {
        ok: false,
        error:
          'iyzico kart iadesi sandbox doğrulamasına kadar kapalı; banka iadesi (IBAN) ile devam edin'
      };
    }

    const paymentId = input.paymentId.replace(/^iyzico:/, '').trim();
    if (!/^\d+$/.test(paymentId)) {
      return { ok: false, blockFallback: true, error: 'İyzico paymentId eksik veya geçersiz' };
    }

    const order = await prisma.order.findUnique({
      where: { id: input.orderId },
      select: { paymentSessionId: true }
    });
    if (!order?.paymentSessionId) {
      return {
        ok: false,
        error: 'Ödeme oturumu (checkout token) bulunamadı; iade kalemi doğrulanamıyor'
      };
    }

    const client = createClient();

    // Ödeme kırılımını sağlayıcıdan oku. Hata → istek hiç gönderilmedi (kesin ret).
    let retrieved: Record<string, unknown>;
    try {
      retrieved = await promisifyRetrieve(client, {
        locale: Iyzipay.LOCALE.TR,
        token: order.paymentSessionId,
        conversationId: input.orderId
      });
    } catch {
      return { ok: false, error: 'İyzico ödeme sorgulanamadı; iade gönderilmedi' };
    }

    const plan = planIyzicoV1Refund(retrieved, { paymentId, amount: input.amount });
    if (!plan.ok) {
      return { ok: false, blockFallback: plan.blockFallback, error: plan.error };
    }

    // Sağlayıcı tarafı geçmiş: panelden yapılmış iade/iptal veya mükerrer ödeme
    // varsa ya da doğrulanamıyorsa istek gönderilmez. (Checkout conversationId = orderId.)
    let details: Record<string, unknown>;
    try {
      details = await promisifyPaymentDetails(client, {
        locale: Iyzipay.LOCALE.TR,
        paymentConversationId: input.orderId
      });
    } catch {
      return {
        ok: false,
        blockFallback: true,
        error: 'iyzico iade geçmişi sorgulanamadı; iade gönderilmedi'
      };
    }
    const history = checkIyzicoProviderRefundHistory(details, {
      paymentId,
      paymentTransactionId: plan.paymentTransactionId
    });
    if (!history.ok) return { ok: false, blockFallback: true, error: history.error };

    const request: Record<string, unknown> = {
      locale: Iyzipay.LOCALE.TR,
      conversationId: input.orderId,
      paymentTransactionId: plan.paymentTransactionId,
      price: plan.price,
      currency: Iyzipay.CURRENCY.TRY,
      ip: '127.0.0.1'
    };

    let result: Record<string, unknown>;
    try {
      result = await promisifyRefund(client, request);
    } catch {
      // İstek gönderilmiş olabilir: sonuç bilinmiyor.
      return {
        ok: false,
        uncertain: true,
        error: 'İyzico iade sonucu belirsiz (bağlantı hatası). iyzico panelinden kontrol edin.'
      };
    }
    return mapIyzicoV1RefundResult(result, plan);
  }
};
