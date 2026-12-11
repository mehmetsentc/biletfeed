import Iyzipay from 'iyzipay';
import { assertPaymentCallAllowed } from '@/lib/runtime/deployment-env';
import { prisma } from '@/lib/db/prisma';
import {
  getIyzicoBaseUrl,
  isIyzicoConfigured
} from '@/lib/payments/config';
import { cacheIyzicoCheckout } from '@/lib/payments/iyzico-checkout-cache';
import { createHmac, timingSafeEqual } from 'crypto';
import { formatMinor, stripTrailingZeros, toMinor } from '@/lib/payments/money';
import {
  isCardRefundEnabled,
  isCardRefundKillSwitchOn,
  isIyzicoRefundV2Enabled,
  iyzicoSignatureMode
} from '@/lib/payments/financial-flags';
import type { PaymentCaptureItem } from '@/lib/payments/types';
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

function promisifyRefundV2(
  client: IyzipayClient,
  request: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const resource = (client as unknown as {
    refundV2?: { create: (req: unknown, cb: (err: Error, result: unknown) => void) => void };
  }).refundV2;
  if (!resource) return Promise.reject(new Error('iyzipay refundV2 kaynağı yok'));
  return new Promise((resolve, reject) => {
    resource.create(request, (err, result) => {
      if (err) reject(err);
      else resolve((result ?? {}) as Record<string, unknown>);
    });
  });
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
 * Production hotfix f2cd70f'den korunmuştur. Resmi doküman (Raporlama → GET
 * /v2/reporting/payment/details): `payments[].paymentRefundStatus` ∈
 * NOT_REFUNDED | PARTIALLY_REFUNDED | TOTALLY_REFUNDED, `payments[].cancels[]`,
 * `itemTransactions[].refunds[]`. Yalnızca KANITLANMIŞ temiz geçmişte izin
 * verilir; alan yoksa, şekil farklıysa, ödeme bulunamazsa veya aynı sipariş için
 * ikinci başarılı ödeme varsa → ret (istek gönderilmez, manuel inceleme).
 * Not: defterde başarılı önceki kısmi iade varsa sağlayıcı durumu
 * PARTIALLY_REFUNDED olur ve ikinci kart iadesi de manuel incelemeye düşer —
 * sandbox doğrulamasına kadar bilinçli olarak tutucu.
 */
export function checkIyzicoProviderRefundHistory(
  details: Record<string, unknown>,
  input: { paymentId: string; paymentTransactionId?: string }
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
    return fail("Bu sipariş için iyzico'da birden fazla başarılı ödeme var; manuel inceleme gerekli");
  }
  const p = match[0]!;
  if (String(p.paymentStatus ?? '') !== '1') return fail('Ödeme iyzico raporlamasında başarılı görünmüyor');
  if (p.paymentRefundStatus !== 'NOT_REFUNDED') {
    return fail("iyzico'da bu ödeme için daha önce iade kaydı var (panel dahil); manuel inceleme gerekli");
  }
  if (!isEmptyOrMissingArray(p.cancels)) {
    return fail("iyzico'da bu ödeme için iptal kaydı var; manuel inceleme gerekli");
  }
  const items = Array.isArray(p.itemTransactions)
    ? (p.itemTransactions as Array<Record<string, unknown>>)
    : null;
  if (!items) return fail('iyzico raporlamasında ödeme kırılımı yok; iade geçmişi doğrulanamadı');
  if (input.paymentTransactionId) {
    const item = items.find((i) => String(i.paymentTransactionId ?? '') === input.paymentTransactionId);
    if (!item) return fail('Ödeme kırılımı iyzico raporlamasında bulunamadı');
  }
  if (items.some((i) => !isEmptyOrMissingArray(i.refunds))) {
    return fail("iyzico'da bu ödeme kırılımı için iade kaydı var; manuel inceleme gerekli");
  }
  return { ok: true };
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

/**
 * GÖREV 02.1 — iyzico yanıt imzası (resmi doküman "İmza Yanıtının Doğrulanması"):
 * HMAC-SHA256(secretKey, alanlar ':' ile birleştirilmiş), hex. Fiyat alanları
 * ardıl sıfırsız yazılır. Alan sırası uç noktaya göre:
 *  - CheckoutForm sonucu: paymentStatus, paymentId, currency, basketId,
 *    conversationId, paidPrice, price, token
 *  - Refund (v1 ve v2): paymentId, price, currency, conversationId
 * Ayırıcı (':') SDK'nın `calculateHmacSHA256Signature` yardımcısından alınmıştır.
 */
export function computeIyzicoSignature(parts: Array<string | number | null | undefined>, secretKey: string): string {
  return createHmac('sha256', secretKey)
    .update(parts.map((p) => (p === null || p === undefined ? '' : String(p))).join(':'))
    .digest('hex');
}

function priceForSignature(v: unknown): string {
  return v === null || v === undefined ? '' : stripTrailingZeros(typeof v === 'number' ? v : String(v));
}

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a.toLowerCase());
  const bb = Buffer.from(b.toLowerCase());
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** undefined: imza yok veya anahtar yok (doğrulanamadı) */
export function verifyCheckoutRetrieveSignature(
  result: Record<string, unknown>,
  secretKey: string | undefined
): boolean | undefined {
  const sig = typeof result.signature === 'string' ? result.signature : '';
  if (!sig || !secretKey) return undefined;
  const expected = computeIyzicoSignature(
    [
      result.paymentStatus as string,
      result.paymentId as string,
      result.currency as string,
      result.basketId as string,
      result.conversationId as string,
      priceForSignature(result.paidPrice),
      priceForSignature(result.price),
      result.token as string
    ],
    secretKey
  );
  return safeEqualHex(sig, expected);
}

export function verifyRefundSignature(
  result: Record<string, unknown>,
  secretKey: string | undefined
): boolean | undefined {
  const sig = typeof result.signature === 'string' ? result.signature : '';
  if (!sig || !secretKey) return undefined;
  const expected = computeIyzicoSignature(
    [
      result.paymentId as string,
      priceForSignature(result.price),
      result.currency as string,
      result.conversationId as string
    ],
    secretKey
  );
  return safeEqualHex(sig, expected);
}

/**
 * Ödeme kırılımları. Resmi alan adı `itemTransactions`'tır (doküman + SDK
 * test verisi). Eski kod `paymentItems` okuyordu → kırılım hiç bulunamıyordu.
 */
export function extractIyzicoItems(result: Record<string, unknown>): PaymentCaptureItem[] {
  const raw = Array.isArray(result.itemTransactions)
    ? result.itemTransactions
    : Array.isArray(result.paymentItems)
      ? result.paymentItems
      : [];
  const items: PaymentCaptureItem[] = [];
  for (const it of raw as Array<Record<string, unknown>>) {
    const tx = it?.paymentTransactionId ?? it?.paymentTransactionID;
    const paid = toMinor((it?.paidPrice ?? it?.price) as number | string | undefined);
    if ((typeof tx !== 'string' && typeof tx !== 'number') || paid === null) continue;
    items.push({
      paymentTransactionId: String(tx).trim(),
      itemId: typeof it.itemId === 'string' ? it.itemId : undefined,
      paidPriceMinor: paid
    });
  }
  return items;
}

export function mapIyzicoRetrieveToVerify(
  result: Record<string, unknown>,
  fallbackOrderId?: string,
  secretKey?: string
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
    ...(typeof result.token === 'string' && result.token.trim()
      ? { sessionId: result.token.trim() }
      : {}),
    amount,
    currency:
      typeof result.currency === 'string' ? result.currency : 'TRY',
    items: extractIyzicoItems(result),
    fraudStatus: Number.isFinite(fraudStatus) ? fraudStatus : undefined,
    signatureValid: verifyCheckoutRetrieveSignature(result, secretKey)
  };
}

/**
 * İmza uyuşmazlığı: `log` modunda yalnızca kaydedilir (akış değişmez);
 * `enforce` modunda sonuç olduğu gibi döner, çağıran (handleVerifiedPayment)
 * signatureValid=false'u manual_review'a çevirir.
 */
function applySignaturePolicy(v: PaymentVerifyResult, where: string): PaymentVerifyResult {
  if (v.signatureValid === false) {
    console.warn('[iyzico] response_signature_mismatch', {
      where,
      mode: iyzicoSignatureMode(),
      orderId: v.orderId
    });
  }
  return v;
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

    const secret = process.env.IYZICO_SECRET_KEY?.trim();
    const preliminary = mapIyzicoRetrieveToVerify(result, undefined, secret);
    if (preliminary.orderId) return applySignaturePolicy(preliminary, 'callback');

    const order = await prisma.order.findFirst({
      where: { paymentSessionId: token },
      select: { id: true }
    });
    return applySignaturePolicy(mapIyzicoRetrieveToVerify(result, order?.id, secret), 'callback');
  },

  /**
   * GÖREV 02/02.1 — iade sonucu üç değerlidir (bkz. PaymentRefundOutcome):
   *  - İstek gönderilmeden dönülen her durum `failed` (para hareketi yok).
   *  - iyzico `status=success` → `succeeded`.
   *  - iyzico `status=failure` + errorCode → `failed` (PSP açıkça reddetti).
   *  - İstek gönderildikten sonra ağ hatası / çözümlenemeyen yanıt → `unknown`.
   *  - `IYZICO_SIGNATURE_MODE=enforce` iken başarılı yanıtın imzası tutmazsa → `unknown`.
   *
   * Resmi doküman (İptal ve İade): v1 `/payment/refund` paymentTransactionId
   * (ödeme kırılımı) ile, tutar kırılımın kalan iade edilebilir tutarını aşamaz;
   * v2 `/v2/payment/refund` paymentId ile, kırılımı iyzico seçer. conversationId
   * yalnızca istek/yanıt eşleştirmesidir; idempotency garantisi belgelenmemiştir.
   * v2 sandbox doğrulamasına kadar kapalıdır (IYZICO_REFUND_V2_VERIFIED).
   */
  /**
   * Salt okunur: iyzico raporlamada ödemenin iade/iptal geçmişi temiz mi?
   * Kart iadesi bayrağından bağımsızdır (banka iadesi öncesi zorunlu kontrol).
   * Sorgu yapılamazsa / yanıt beklenen yapıda değilse ok=false (fail-closed).
   */
  async verifyRefundHistory(input) {
    if (!this.isConfigured()) {
      return { ok: false as const, error: 'iyzico yapılandırılmamış; iade geçmişi doğrulanamadı' };
    }
    const paymentId = input.paymentId.replace(/^iyzico:/, '').trim();
    if (!paymentId || !/^\d+$/.test(paymentId)) {
      return { ok: false as const, error: 'iyzico paymentId geçersiz; iade geçmişi doğrulanamadı' };
    }
    try {
      const client = createClient();
      const details = await promisifyPaymentDetails(client, {
        locale: Iyzipay.LOCALE.TR,
        paymentConversationId: input.orderId
      });
      return checkIyzicoProviderRefundHistory(details, {
        paymentId,
        paymentTransactionId: input.paymentTransactionId
      });
    } catch {
      return { ok: false as const, error: 'iyzico iade geçmişi sorgulanamadı' };
    }
  },

  async refundPayment(input) {
    if (!this.isConfigured()) {
      throw new PaymentNotConfiguredError('iyzico');
    }
    // Kart iadesi sandbox doğrulamasına ve ayrı onaya kadar kapalıdır
    // (IYZICO_V1_REFUND_ENABLED; production hotfix ile aynı varsayılan).
    if (!isCardRefundEnabled()) {
      return {
        ok: false,
        outcome: 'failed',
        errorCode: 'CARD_REFUND_DISABLED',
        error: 'iyzico kart iadesi sandbox doğrulamasına kadar kapalı; iade isteği gönderilmedi (banka iadesi / manuel inceleme)'
      };
    }
    if (isCardRefundKillSwitchOn()) {
      return {
        ok: false,
        outcome: 'failed',
        errorCode: 'CARD_REFUND_DISABLED',
        error: 'Kart iadesi geçici olarak kapalı (IYZICO_CARD_REFUND_DISABLED); iade isteği gönderilmedi'
      };
    }

    const paymentId = input.paymentId.replace(/^iyzico:/, '').trim();
    if (!paymentId || !/^\d+$/.test(paymentId)) {
      return {
        ok: false,
        outcome: 'failed',
        errorCode: 'PAYMENT_ID_MISSING',
        error: 'İyzico paymentId eksik veya geçersiz'
      };
    }
    const amountMinor = toMinor(input.amount);
    if (amountMinor === null || amountMinor <= 0) {
      return { ok: false, outcome: 'failed', errorCode: 'AMOUNT_INVALID', error: 'Geçersiz iade tutarı' };
    }

    const client = createClient();
    const conversationId = input.refundId ?? input.orderId;
    const useV2 = isIyzicoRefundV2Enabled();

    const request: Record<string, unknown> = {
      locale: Iyzipay.LOCALE.TR,
      conversationId,
      price: formatMinor(amountMinor),
      currency: Iyzipay.CURRENCY.TRY,
      ip: '127.0.0.1'
    };

    let txId = input.paymentTransactionId?.trim() || '';
    if (useV2) {
      request.paymentId = paymentId;
    } else if (txId) {
      request.paymentTransactionId = txId;
    } else {
      // Kırılım verilmedi: yalnızca tek kırılımlı ödemede güvenle belirlenebilir.
      let items: PaymentCaptureItem[] = [];
      try {
        const order = await prisma.order.findUnique({
          where: { id: input.orderId },
          select: { paymentSessionId: true }
        });
        if (order?.paymentSessionId) {
          const retrieved = await promisifyRetrieve(client, {
            locale: Iyzipay.LOCALE.TR,
            token: order.paymentSessionId,
            conversationId: input.orderId
          });
          if (String(retrieved.paymentId ?? '') === paymentId) items = extractIyzicoItems(retrieved);
        }
      } catch {
        // retrieve başarısız: kırılım bilinmiyor
      }
      if (items.length !== 1) {
        return {
          ok: false,
          outcome: 'failed',
          errorCode: items.length > 1 ? 'MULTI_ITEM_V1_UNSUPPORTED' : 'TRANSACTION_ID_UNKNOWN',
          error:
            items.length > 1
              ? 'Çok kırılımlı ödeme: kırılım belirtilmeden iade gönderilmez (kırılım bazlı iade veya banka iadesi)'
              : 'İyzico ödeme kırılımı bulunamadı; iade isteği gönderilmedi'
        };
      }
      if (amountMinor > items[0]!.paidPriceMinor) {
        return { ok: false, outcome: 'failed', errorCode: 'AMOUNT_EXCEEDS_ITEM', error: 'İade tutarı kırılım tutarını aşıyor' };
      }
      txId = items[0]!.paymentTransactionId;
      request.paymentTransactionId = txId;
    }

    // Sağlayıcı tarafı geçmiş (panelden yapılmış iade/iptal dahil): kanıtlanmış
    // temiz geçmiş yoksa istek gönderilmez.
    try {
      const details = await promisifyPaymentDetails(client, {
        locale: Iyzipay.LOCALE.TR,
        paymentConversationId: input.orderId
      });
      const history = checkIyzicoProviderRefundHistory(details, {
        paymentId,
        paymentTransactionId: txId || undefined
      });
      if (!history.ok) {
        return { ok: false, outcome: 'failed', errorCode: 'PROVIDER_HISTORY_UNVERIFIED', error: history.error };
      }
    } catch {
      return {
        ok: false,
        outcome: 'failed',
        errorCode: 'PROVIDER_HISTORY_UNVERIFIED',
        error: 'iyzico iade geçmişi sorgulanamadı; iade isteği gönderilmedi'
      };
    }

    let result: Record<string, unknown>;
    try {
      result = useV2
        ? await promisifyRefundV2(client, request)
        : await promisifyRefund(client, request);
    } catch (err) {
      // İstek gönderilmiş olabilir; sonuç bilinmiyor.
      return {
        ok: false,
        outcome: 'unknown',
        errorCode: 'NETWORK_OR_TIMEOUT',
        error: err instanceof Error ? err.message.slice(0, 300) : 'İyzico iade yanıtı alınamadı',
        paymentTransactionId: txId || undefined
      };
    }

    const status = String(result.status ?? '').toLowerCase();
    const signatureValid = verifyRefundSignature(result, process.env.IYZICO_SECRET_KEY?.trim());
    const retryable = typeof result.retryable === 'boolean' ? result.retryable : undefined;
    // Hassas veri yok: kart/alıcı alanları alınmaz
    const raw = {
      api: useV2 ? 'v2' : 'v1',
      status: result.status ?? null,
      errorCode: result.errorCode ?? null,
      conversationId: result.conversationId ?? null,
      paymentId: result.paymentId ?? null,
      paymentTransactionId: result.paymentTransactionId ?? null,
      price: result.price ?? null,
      currency: result.currency ?? null,
      hostReference: result.hostReference ?? null,
      refundHostReference: result.refundHostReference ?? null,
      retryable: retryable ?? null,
      signatureValid: signatureValid ?? null
    };

    if (status === 'success') {
      if (signatureValid === false) {
        console.warn('[iyzico] refund_signature_mismatch', { mode: iyzicoSignatureMode(), conversationId });
        if (iyzicoSignatureMode() === 'enforce') {
          return {
            ok: false,
            outcome: 'unknown',
            errorCode: 'SIGNATURE_MISMATCH',
            error: 'İade yanıtının imzası doğrulanamadı; PSP panelinden doğrulayın',
            raw,
            paymentTransactionId: txId || undefined,
            signatureValid
          };
        }
      }
      // Yanıttaki tutar istenenden farklıysa sonuç belirsizdir (manuel doğrulama)
      const returnedMinor = toMinor(result.price as number | string | undefined);
      if (returnedMinor !== null && returnedMinor !== amountMinor) {
        return {
          ok: false,
          outcome: 'unknown',
          errorCode: 'AMOUNT_MISMATCH_IN_RESPONSE',
          error: 'PSP farklı bir iade tutarı bildirdi',
          raw,
          paymentTransactionId: txId || undefined,
          signatureValid
        };
      }
      const refundRef =
        typeof result.refundHostReference === 'string' && result.refundHostReference
          ? `iyzico-refund:${result.refundHostReference}`
          : result.paymentTransactionId != null
            ? String(result.paymentTransactionId)
            : result.paymentId != null
              ? String(result.paymentId)
              : `iyzico-refund:${conversationId}`;
      return {
        ok: true,
        outcome: 'succeeded',
        providerRefundId: refundRef,
        raw,
        paymentTransactionId: (result.paymentTransactionId != null ? String(result.paymentTransactionId) : txId) || undefined,
        retryable,
        signatureValid
      };
    }

    const code = result.errorCode != null ? String(result.errorCode) : '';
    const msg =
      typeof result.errorMessage === 'string' ? result.errorMessage : 'İyzico iade başarısız';
    if (status === 'failure' && code) {
      return { ok: false, outcome: 'failed', errorCode: code, error: msg, raw, paymentTransactionId: txId || undefined, retryable };
    }
    return {
      ok: false,
      outcome: 'unknown',
      errorCode: code || 'UNPARSEABLE_RESPONSE',
      error: msg,
      raw,
      paymentTransactionId: txId || undefined
    };
  },

  /** Mutabakat: bekleyen siparişin checkout token'ı ile PSP'deki gerçek durumu */
  async retrieveCheckoutStatus(order) {
    if (!this.isConfigured() || !order.paymentSessionId) return null;
    const client = createClient();
    const result = await promisifyRetrieve(client, {
      locale: Iyzipay.LOCALE.TR,
      token: order.paymentSessionId,
      conversationId: order.id
    });
    return applySignaturePolicy(
      mapIyzicoRetrieveToVerify(result, order.id, process.env.IYZICO_SECRET_KEY?.trim()),
      'reconciliation'
    );
  }
};
