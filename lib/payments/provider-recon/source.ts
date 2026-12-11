/**
 * GÖREV 03 — Sağlayıcı raporlama kaynağı (yalnızca OKUMA).
 *
 * iyzico resmi SDK (iyzipay 2.0.71) kaynakları:
 *  - reportingTransactions.retrieve  → GET /v2/reporting/payment/transactions
 *    (transactionDate=YYYY-MM-DD, page≥1; yanıt: transactions[], currentPage,
 *    totalPageCount)
 *  - reportingTransactionDetails.retrieve → GET /v2/reporting/payment/details
 *    (SDK yalnızca paymentConversationId'yi eşler; resmi API paymentId'yi de
 *    kabul eder ama SDK göndermez → paymentId ile doğrudan sorgu YAPILMAZ.
 *    Bizde ödeme conversationId'si = sipariş id'si olduğundan sipariş
 *    üzerinden sorgulanır.)
 *
 * Bu modül para hareketi yapmaz. Kart/BIN/son dört hane/IP alanları hiç
 * okunmaz ve saklanmaz. Sağlayıcı ham yanıtı loglanmaz.
 * Okuma istekleri güvenle yeniden denenebilir (yan etkisiz); hız sınırı için
 * istekler arasında asgari bekleme uygulanır (iyzico resmi limit yayınlamıyor).
 */
import Iyzipay from 'iyzipay';
import { assertPaymentCallAllowed } from '@/lib/runtime/deployment-env';
import { getIyzicoBaseUrl, isIyzicoConfigured } from '@/lib/payments/config';
import { toMinor } from '@/lib/payments/money';

export type ProviderTx = {
  transactionType: string; // PAYMENT | REFUND | CANCEL | ...
  transactionId: string;
  paymentId: string | null;
  paymentTxId: string | null;
  conversationId: string | null;
  basketId: string | null;
  /** PAYMENT: kırılımın paidPrice'ı; REFUND/CANCEL: iade tutarı (price) */
  amountMinor: number | null;
  currency: string | null;
  providerStatus: string | null;
  afterSettlement: boolean | null;
  transactionDate: string | null;
};

export type ProviderTxPage = {
  transactions: ProviderTx[];
  currentPage: number;
  totalPageCount: number;
};

export type ProviderRefundDetail = {
  refundTxId: string;
  conversationId: string | null;
  amountMinor: number | null;
  status: string | null;
  createdDate: string | null;
  currency: string | null;
};

export type ProviderPaymentDetail = {
  paymentId: string;
  conversationId: string | null;
  basketId: string | null;
  status: string | null;
  refundStatus: string | null;
  paidMinor: number | null;
  currency: string | null;
  items: Array<{ paymentTransactionId: string; paidMinor: number | null; refunds: ProviderRefundDetail[] }>;
  cancelCount: number;
};

export class ProviderReportingError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean
  ) {
    super(message);
    this.name = 'ProviderReportingError';
  }
}

export interface ReconSource {
  readonly provider: string;
  listTransactions(businessDate: string, page: number): Promise<ProviderTxPage>;
  /** paymentConversationId (= sipariş id) ile ödeme detayları; bulunamazsa [] */
  paymentDetails(paymentConversationId: string): Promise<ProviderPaymentDetail[]>;
}

const str = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : String(v).trim();

export function mapReportingTx(raw: Record<string, unknown>): ProviderTx | null {
  const type = str(raw.transactionType)?.toUpperCase() ?? null;
  const id = str(raw.transactionId);
  if (!type || !id) return null;
  const amountSource = type === 'PAYMENT' ? raw.paidPrice : raw.price;
  const after = raw.afterSettlement ?? raw.isAfterSettlement;
  return {
    transactionType: type,
    transactionId: id,
    paymentId: str(raw.paymentId),
    paymentTxId: str(raw.paymentTxId),
    conversationId: str(raw.conversationId),
    basketId: str(raw.basketId),
    amountMinor: toMinor(amountSource as number | string | undefined),
    currency: str(raw.transactionCurrency ?? raw.currency),
    providerStatus: str(raw.transactionStatus),
    afterSettlement: after === undefined || after === null ? null : Boolean(Number(after)) || after === true,
    transactionDate: str(raw.transactionDate)
  };
}

export function mapPaymentDetail(raw: Record<string, unknown>): ProviderPaymentDetail | null {
  const paymentId = str(raw.paymentId);
  if (!paymentId) return null;
  const items = Array.isArray(raw.itemTransactions) ? (raw.itemTransactions as Array<Record<string, unknown>>) : [];
  return {
    paymentId,
    conversationId: str(raw.paymentConversationId),
    basketId: str(raw.basketId),
    status: str(raw.paymentStatus),
    refundStatus: str(raw.paymentRefundStatus),
    paidMinor: toMinor(raw.paidPrice as number | string | undefined),
    currency: str(raw.currency),
    cancelCount: Array.isArray(raw.cancels) ? raw.cancels.length : 0,
    items: items
      .map((it) => ({
        paymentTransactionId: str(it.paymentTransactionId) ?? '',
        paidMinor: toMinor(it.paidPrice as number | string | undefined),
        refunds: (Array.isArray(it.refunds) ? (it.refunds as Array<Record<string, unknown>>) : [])
          .map((r) => ({
            refundTxId: str(r.refundTxId) ?? '',
            conversationId: str(r.refundConversationId),
            amountMinor: toMinor(r.refundPrice as number | string | undefined),
            status: str(r.refundStatus),
            createdDate: str(r.createdDate),
            currency: str(r.currencyCode)
          }))
          .filter((r) => r.refundTxId)
      }))
      .filter((it) => it.paymentTransactionId)
  };
}

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export type ReadPolicy = {
  timeoutMs: number;
  maxAttempts: number;
  backoffMs: number;
  minIntervalMs: number;
  sleep: Sleep;
};

export const DEFAULT_READ_POLICY: ReadPolicy = {
  timeoutMs: 20_000,
  maxAttempts: 3,
  backoffMs: 1_000,
  minIntervalMs: Number(process.env.RECON_MIN_INTERVAL_MS ?? 300) || 300,
  sleep: realSleep
};

/** Zaman aşımı + yeniden deneme + istekler arası asgari bekleme (yalnızca okuma için) */
export function createReadGate(policy: ReadPolicy) {
  let last = 0;
  return async function read<T>(label: string, fn: () => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
      const wait = last + policy.minIntervalMs - Date.now();
      if (wait > 0) await policy.sleep(wait);
      last = Date.now();
      try {
        return await withTimeout(fn(), policy.timeoutMs, label);
      } catch (err) {
        lastErr = err;
        const retryable = !(err instanceof ProviderReportingError) || err.retryable;
        if (!retryable || attempt === policy.maxAttempts) break;
        await policy.sleep(policy.backoffMs * 2 ** (attempt - 1));
      }
    }
    if (lastErr instanceof ProviderReportingError) throw lastErr;
    throw new ProviderReportingError(
      'PROVIDER_UNREACHABLE',
      `${label}: ${lastErr instanceof Error ? lastErr.name : 'hata'}`,
      true
    );
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => timer && clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new ProviderReportingError('TIMEOUT', `${label} zaman aşımı`, true)), ms);
    })
  ]);
}

type SdkCallback = (err: Error | null, res: Record<string, unknown> | null) => void;
type SdkResource = { retrieve: (req: Record<string, unknown>, cb: SdkCallback) => void };

function call(resource: SdkResource, req: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    resource.retrieve(req, (err, res) => {
      if (err) return reject(err);
      if (!res || typeof res !== 'object') {
        return reject(new ProviderReportingError('UNPARSEABLE_RESPONSE', 'Yanıt çözümlenemedi', true));
      }
      if (res.status !== 'success') {
        const code = str(res.errorCode) ?? 'PROVIDER_FAILURE';
        // Yalnızca kod — hata metni sağlayıcıdan geldiği gibi loglanmaz
        return reject(new ProviderReportingError(`IYZICO_${code}`, `iyzico raporlama hatası (${code})`, false));
      }
      resolve(res);
    });
  });
}

export function createIyzicoReconSource(policy: Partial<ReadPolicy> = {}): ReconSource {
  if (!isIyzicoConfigured()) {
    throw new ProviderReportingError('PROVIDER_NOT_CONFIGURED', 'iyzico yapılandırılmamış', false);
  }
  // production dışında yalnızca sandbox (canlı anahtarlar Preview'da ağa çıkmaz)
  assertPaymentCallAllowed('iyzico', getIyzicoBaseUrl());
  const client = new Iyzipay({
    apiKey: process.env.IYZICO_API_KEY!.trim(),
    secretKey: process.env.IYZICO_SECRET_KEY!.trim(),
    uri: getIyzicoBaseUrl()
  }) as unknown as { reportingTransactions: SdkResource; reportingTransactionDetails: SdkResource };
  const read = createReadGate({ ...DEFAULT_READ_POLICY, ...policy });

  return {
    provider: 'iyzico',
    async listTransactions(businessDate, page) {
      const res = await read(`transactions:${businessDate}:${page}`, () =>
        call(client.reportingTransactions, { locale: 'tr', transactionDate: businessDate, page })
      );
      const list = Array.isArray(res.transactions) ? (res.transactions as Array<Record<string, unknown>>) : [];
      return {
        transactions: list.map(mapReportingTx).filter((t): t is ProviderTx => t !== null),
        currentPage: Number(res.currentPage ?? page) || page,
        totalPageCount: Math.max(0, Number(res.totalPageCount ?? 0) || 0)
      };
    },
    async paymentDetails(paymentConversationId) {
      const res = await read(`details:${paymentConversationId.slice(0, 8)}`, () =>
        call(client.reportingTransactionDetails, { locale: 'tr', paymentConversationId })
      );
      const list = Array.isArray(res.payments) ? (res.payments as Array<Record<string, unknown>>) : [];
      return list.map(mapPaymentDetail).filter((p): p is ProviderPaymentDetail => p !== null);
    }
  };
}
