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

  /**
   * GÖREV 02 — iade sonucu üç değerlidir (bkz. PaymentRefundOutcome):
   *  - İstek gönderilmeden dönülen her durum `failed` (para hareketi yok).
   *  - iyzico `status=success` → `succeeded`.
   *  - iyzico `status=failure` + errorCode → `failed` (PSP açıkça reddetti).
   *  - İstek gönderildikten sonra ağ hatası / çözümlenemeyen yanıt → `unknown`.
   *
   * API seçimi: varsayılan v1 (`/payment/refund`, paymentTransactionId ile;
   * production'da bugüne kadar kullanılan yol). `IYZICO_REFUND_API=v2`
   * (`/v2/payment/refund`, paymentId ile) iyzico sandbox'ta doğrulanmadan
   * production'da açılmamalıdır. iyzico'nun idempotency garantisi resmi
   * dokümandan doğrulanamadı; conversationId yalnızca eşleştirme referansıdır.
   */
  async refundPayment(input) {
    if (!this.isConfigured()) {
      throw new PaymentNotConfiguredError('iyzico');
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

    const client = createClient();
    const conversationId = input.refundId ?? input.orderId;
    const useV2 = (process.env.IYZICO_REFUND_API ?? '').trim().toLowerCase() === 'v2';

    const request: Record<string, unknown> = {
      locale: Iyzipay.LOCALE.TR,
      conversationId,
      price: formatPrice(input.amount),
      currency: Iyzipay.CURRENCY.TRY,
      ip: '127.0.0.1'
    };

    if (useV2) {
      request.paymentId = paymentId;
    } else {
      // v1: kalem bazlı paymentTransactionId gerekir. Tek kalemli ödemede
      // güvenli; çok kalemlide ilk kaleme iade, kalem tutarını aşabilir ve
      // yanlış kalemi iade eder → istek GÖNDERİLMEZ, manuel/v2 gerekir.
      let items: unknown[] = [];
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
          if (Array.isArray(retrieved.paymentItems)) items = retrieved.paymentItems;
        }
      } catch {
        // retrieve başarısız: işlem kimliği bilinmiyor
      }
      if (items.length !== 1) {
        return {
          ok: false,
          outcome: 'failed',
          errorCode: items.length > 1 ? 'MULTI_ITEM_V1_UNSUPPORTED' : 'TRANSACTION_ID_UNKNOWN',
          error:
            items.length > 1
              ? 'Çok kalemli ödeme v1 iade ile güvenli iade edilemez (banka iadesi veya doğrulanmış v2 gerekir)'
              : 'İyzico ödeme kalemi bulunamadı; iade isteği gönderilmedi'
        };
      }
      const first = items[0] as Record<string, unknown>;
      const txId = first.paymentTransactionId ?? first.paymentTransactionID;
      if (typeof txId !== 'string' && typeof txId !== 'number') {
        return {
          ok: false,
          outcome: 'failed',
          errorCode: 'TRANSACTION_ID_UNKNOWN',
          error: 'İyzico paymentTransactionId bulunamadı; iade isteği gönderilmedi'
        };
      }
      request.paymentTransactionId = String(txId).trim();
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
        error: err instanceof Error ? err.message.slice(0, 300) : 'İyzico iade yanıtı alınamadı'
      };
    }

    const status = String(result.status ?? '').toLowerCase();
    const raw = {
      api: useV2 ? 'v2' : 'v1',
      status: result.status ?? null,
      errorCode: result.errorCode ?? null,
      conversationId: result.conversationId ?? null,
      paymentId: result.paymentId ?? null,
      paymentTransactionId: result.paymentTransactionId ?? null,
      price: result.price ?? null,
      currency: result.currency ?? null
    };

    if (status === 'success') {
      const refundId =
        result.paymentTransactionId != null
          ? String(result.paymentTransactionId)
          : result.paymentId != null
            ? String(result.paymentId)
            : `iyzico-refund:${conversationId}`;
      return { ok: true, outcome: 'succeeded', providerRefundId: refundId, raw };
    }

    const code = result.errorCode != null ? String(result.errorCode) : '';
    const msg =
      typeof result.errorMessage === 'string' ? result.errorMessage : 'İyzico iade başarısız';
    if (status === 'failure' && code) {
      return { ok: false, outcome: 'failed', errorCode: code, error: msg, raw };
    }
    return { ok: false, outcome: 'unknown', errorCode: code || 'UNPARSEABLE_RESPONSE', error: msg, raw };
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
    return mapIyzicoRetrieveToVerify(result, order.id);
  }
};
