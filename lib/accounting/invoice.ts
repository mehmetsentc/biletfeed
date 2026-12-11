import type { InvoiceType, Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { companyLegal } from '@/lib/config/company';
import { splitGrossAmount } from '@/lib/accounting/tax';
import { logAccountingAudit } from '@/lib/accounting/audit';
import { isUniqueViolation } from '@/lib/accounting/db-errors';
import { readEInvoiceMeta } from '@/lib/accounting/einvoice/meta';
import {
  normalizeTaxIdDigits,
  resolveBuyerInvoiceKind
} from '@/lib/accounting/einvoice/nihai-tuketici';

export {
  normalizeTaxIdDigits,
  GIB_NIHAI_TUKETICI_TAX_ID,
  isNihaiTuketiciTaxId,
  effectiveGibBuyerTaxId,
  resolveBuyerInvoiceKind,
  buyerInvoiceKindLabel
} from '@/lib/accounting/einvoice/nihai-tuketici';

type Tx = Prisma.TransactionClient;

/** Fatura numarası öneki: BF<yıl> (sunucu saatine göre; mevcut biçim korunur) */
export function invoiceNumberPrefix(date: Date = new Date()): string {
  return `BF${date.getFullYear()}`;
}

/**
 * Yarışsız fatura numarası (RC muhasebe).
 *
 * `invoice_number_counters` satırı `INSERT … ON CONFLICT DO UPDATE` ile satır
 * kilidi altında artırılır; kilit çağıran transaction bitene kadar tutulur.
 * Fatura INSERT'i aynı transaction'da yapıldığı için:
 *  - eşzamanlı iki fatura aynı numarayı alamaz,
 *  - transaction geri alınırsa sayaç da geri alınır (boşluk oluşmaz).
 * Sayaç ilk kez (veya eski sürüm numara üretmişse) mevcut en büyük
 * `BF<yıl>NNNNNN` numarasından devam eder; mevcut numaralar DEĞİŞMEZ.
 */
export async function allocateInvoiceNumber(
  tx: Tx,
  prefix: string = invoiceNumberPrefix()
): Promise<string> {
  const startAt = prefix.length + 1;
  const rows = await tx.$queryRaw<Array<{ last_number: number }>>`
    INSERT INTO invoice_number_counters (prefix, last_number, updated_at)
    VALUES (
      ${prefix},
      COALESCE((
        SELECT MAX(SUBSTRING(invoice_number FROM ${startAt}::int)::bigint)
        FROM invoices
        WHERE invoice_number LIKE ${prefix + '%'}
          AND SUBSTRING(invoice_number FROM ${startAt}::int) ~ '^[0-9]{1,9}$'
      ), 0) + 1,
      NOW()
    )
    ON CONFLICT (prefix) DO UPDATE
      SET last_number = GREATEST(invoice_number_counters.last_number, EXCLUDED.last_number - 1) + 1,
          updated_at = NOW()
    RETURNING last_number
  `;
  const seq = Number(rows[0]?.last_number);
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    throw new Error('Fatura numarası üretilemedi');
  }
  return `${prefix}${String(seq).padStart(6, '0')}`;
}

/**
 * Belge tipi: 10 haneli VKN → e_fatura; aksi (boş / TCKN / nihai tüketici) → e_arsiv.
 * B2C perakende varsayılanı e-Arşiv’dir; TCKN zorunlu değildir.
 */
export function resolveInvoiceType(
  buyerTaxNumber?: string | null
): InvoiceType {
  if (normalizeTaxIdDigits(buyerTaxNumber).length === 10) return 'e_fatura';
  return 'e_arsiv';
}

/** Admin UI: önerilen tip (override edilebilir) */
export function suggestedDocumentType(
  buyerTaxNumber?: string | null
): 'e_arsiv' | 'e_fatura' {
  return resolveInvoiceType(buyerTaxNumber) === 'e_fatura'
    ? 'e_fatura'
    : 'e_arsiv';
}

export type EditableInvoiceDocumentType = 'e_arsiv' | 'e_fatura';

/**
 * Admin: fatura belge tipini e_arsiv / e_fatura olarak kaydet.
 * GİB’e başarıyla gönderilmiş kayıtlarda tip kilitlenir.
 */
export async function updateInvoiceDocumentType(params: {
  invoiceId: string;
  type: EditableInvoiceDocumentType;
  actorId?: string | null;
  /** Önerilen tip ile farklıysa admin onayı alındı */
  overrideConfirmed?: boolean;
}): Promise<{
  id: string;
  type: InvoiceType;
  suggestedType: EditableInvoiceDocumentType;
}> {
  await ensureDbConnection();

  const invoice = await prisma.invoice.findUnique({
    where: { id: params.invoiceId },
    select: {
      id: true,
      type: true,
      buyerTaxNumber: true,
      metadata: true,
      eInvoiceUuid: true
    }
  });
  if (!invoice) {
    throw new Error('Fatura bulunamadı');
  }

  if (invoice.type === 'credit_note' || invoice.type === 'proforma') {
    throw new Error('Bu fatura tipinde belge türü değiştirilemez');
  }

  const einv = readEInvoiceMeta(invoice.metadata);
  const gibStatus =
    einv.status ?? (invoice.eInvoiceUuid ? 'submitted' : undefined);
  if (!canEditInvoiceIssuedAt(gibStatus)) {
    throw new Error(
      'GİB’e gönderilmiş veya onaylı faturada belge tipi değiştirilemez'
    );
  }

  const suggested = suggestedDocumentType(invoice.buyerTaxNumber);
  if (params.type !== suggested && !params.overrideConfirmed) {
    throw new Error(
      `Önerilen tip ${suggested === 'e_fatura' ? 'e-Fatura' : 'e-Arşiv'} — farklı seçim için onay gerekli`
    );
  }

  if (invoice.type === params.type) {
    return {
      id: invoice.id,
      type: invoice.type,
      suggestedType: suggested
    };
  }

  const updated = await prisma.invoice.update({
    where: { id: params.invoiceId },
    data: { type: params.type },
    select: { id: true, type: true }
  });

  await logAccountingAudit({
    action: 'invoice.documentType.updated',
    entityType: 'invoice',
    entityId: invoice.id,
    actorId: params.actorId,
    actorRole: 'admin',
    before: { type: invoice.type },
    after: {
      type: updated.type,
      suggestedType: suggested,
      overrideConfirmed: Boolean(params.overrideConfirmed)
    }
  });

  return {
    id: updated.id,
    type: updated.type,
    suggestedType: suggested
  };
}

export interface CreateSaleInvoiceInput {
  orderId: string;
  userId: string;
  buyerName: string;
  buyerTaxNumber?: string | null;
  buyerTaxOffice?: string | null;
  buyerAddress?: string | null;
  totalGross: number;
  currency?: 'TRY' | 'USD' | 'EUR';
  lines: Array<{
    description: string;
    quantity: number;
    unitPriceGross: number;
  }>;
}

/** Sipariş başına tek AKTİF satış faturası (DB: invoices_one_active_sale_per_order) */
export function activeSaleInvoiceWhere(orderId: string): Prisma.InvoiceWhereInput {
  return { orderId, type: { not: 'credit_note' }, status: { not: 'cancelled' } };
}

/** Siparişin satır kilidi — aynı sipariş için muhasebe yazmaları sıraya girer */
async function lockOrderRow(tx: Tx, orderId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
}

/**
 * Satış faturası — sipariş başına en fazla bir aktif fatura.
 * Koruma üç katmanlı: (1) hızlı yol kontrolü, (2) sipariş satır kilidi altında
 * yeniden kontrol + numara + INSERT tek transaction, (3) DB kısmi tekil indeksi;
 * yine de çakışırsa (ör. eski sürümle yarış) mevcut fatura döner.
 */
export async function createSaleInvoice(input: CreateSaleInvoiceInput) {
  const findActive = () =>
    prisma.invoice.findFirst({
      where: activeSaleInvoiceWhere(input.orderId),
      orderBy: { createdAt: 'asc' },
      include: { lines: true }
    });

  const existing = await findActive();
  if (existing) return existing;

  const tax = splitGrossAmount(input.totalGross);
  const type = resolveInvoiceType(input.buyerTaxNumber);
  const buyerKind = resolveBuyerInvoiceKind(input.buyerTaxNumber);
  // DB'de nihai tüketici için null tutulur; GİB katmanı 11111111111 kullanır.
  const storedTax =
    buyerKind === 'nihai_tuketici'
      ? null
      : (input.buyerTaxNumber?.replace(/\D/g, '') || null);

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      await lockOrderRow(tx, input.orderId);
      const again = await tx.invoice.findFirst({
        where: activeSaleInvoiceWhere(input.orderId),
        orderBy: { createdAt: 'asc' },
        include: { lines: true }
      });
      if (again) return { invoice: again, created: false };
      const invoiceNumber = await allocateInvoiceNumber(tx);
      const invoice = await tx.invoice.create({
        data: {
          orderId: input.orderId,
          userId: input.userId,
          invoiceNumber,
          type,
          status: 'issued',
          buyerName: input.buyerName,
          buyerTaxNumber: storedTax,
          buyerTaxOffice: input.buyerTaxOffice ?? null,
          buyerAddress: input.buyerAddress ?? null,
          subtotalNet: tax.subtotalNet,
          vatRate: tax.vatRate,
          vatAmount: tax.vatAmount,
          totalGross: tax.totalGross,
          currency: input.currency ?? 'TRY',
          metadata: {
            buyerKind,
            seller: {
              tradeName: companyLegal.tradeName,
              taxNumber: companyLegal.taxNumber,
              taxOffice: companyLegal.taxOffice,
              address: companyLegal.address
            }
          },
          lines: {
            create: input.lines.map((line) => {
              const lineTax = splitGrossAmount(line.unitPriceGross * line.quantity);
              const unitNet =
                Math.round((lineTax.subtotalNet / line.quantity) * 100) / 100;
              return {
                description: line.description,
                quantity: line.quantity,
                unitPriceNet: unitNet,
                vatRate: lineTax.vatRate,
                vatAmount: lineTax.vatAmount,
                totalGross: lineTax.totalGross
              };
            })
          }
        },
        include: { lines: true }
      });
      return { invoice, created: true };
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const winner = await findActive();
    if (winner) return winner;
    throw err;
  }
  if (!result.created) return result.invoice;

  await logAccountingAudit({
    action: 'invoice.issued',
    entityType: 'invoice',
    entityId: result.invoice.id,
    after: {
      invoiceNumber: result.invoice.invoiceNumber,
      orderId: input.orderId,
      totalGross: tax.totalGross
    }
  });

  return result.invoice;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * İade faturası (credit_note).
 *
 * `refundId` verildiğinde iade başına EN FAZLA BİR belge (DB: invoices.refund_id
 * UNIQUE) ve tutar iadenin tutarıdır: orijinal faturanın tamamıysa satırlar
 * aynalanır, kısmi iadede tek "Kısmi iade" satırı (KDV ayrıştırılmış) yazılır.
 * `refundId` olmadan (eski çağrı) orijinal faturanın tamamı için belge açılır.
 *
 * e-belge gönderimi burada YAPILMAZ: muhasebe işi (lib/accounting/jobs.ts) ayrı,
 * izlenen bir adım olarak gönderir (sonuç bilinmiyorsa yeniden göndermez).
 */
export async function createCreditNoteForRefund(
  orderId: string,
  opts: { refundId?: string; amount?: number } = {}
) {
  const findByRefund = (refundId: string) =>
    prisma.invoice.findUnique({ where: { refundId } });

  if (opts.refundId) {
    const existing = await findByRefund(opts.refundId);
    if (existing) return existing;
  }

  const original = await prisma.invoice.findFirst({
    where: { orderId, status: 'issued', type: { not: 'credit_note' } },
    orderBy: { createdAt: 'asc' },
    include: { lines: true }
  });
  if (!original) return null;

  const fullGross = original.totalGross;
  const requested =
    typeof opts.amount === 'number' && Number.isFinite(opts.amount) && opts.amount > 0
      ? round2(Math.min(opts.amount, fullGross))
      : fullGross;
  const isFull = Math.abs(requested - fullGross) < 0.01;
  const partialTax = isFull ? null : splitGrossAmount(requested, original.vatRate);

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      await lockOrderRow(tx, orderId);
      if (opts.refundId) {
        const again = await tx.invoice.findUnique({
          where: { refundId: opts.refundId }
        });
        if (again) return { invoice: again, created: false };
      }
      const invoiceNumber = await allocateInvoiceNumber(tx);
      const invoice = await tx.invoice.create({
        data: {
          orderId,
          userId: original.userId,
          invoiceNumber,
          type: 'credit_note',
          status: 'issued',
          refundId: opts.refundId ?? null,
          buyerName: original.buyerName,
          buyerTaxNumber: original.buyerTaxNumber,
          buyerTaxOffice: original.buyerTaxOffice,
          buyerAddress: original.buyerAddress,
          subtotalNet: -(partialTax?.subtotalNet ?? original.subtotalNet),
          vatRate: original.vatRate,
          vatAmount: -(partialTax?.vatAmount ?? original.vatAmount),
          totalGross: -(partialTax?.totalGross ?? original.totalGross),
          currency: original.currency,
          metadata: {
            originalInvoiceId: original.id,
            originalInvoiceNumber: original.invoiceNumber,
            ...(opts.refundId ? { refundId: opts.refundId } : {}),
            ...(isFull ? {} : { partial: true })
          },
          lines: {
            create: partialTax
              ? [
                  {
                    description: `Kısmi iade: ${original.invoiceNumber}`,
                    quantity: 1,
                    unitPriceNet: -partialTax.subtotalNet,
                    vatRate: partialTax.vatRate,
                    vatAmount: -partialTax.vatAmount,
                    totalGross: -partialTax.totalGross
                  }
                ]
              : original.lines.map((line) => ({
                  description: `İade: ${line.description}`,
                  quantity: line.quantity,
                  unitPriceNet: -line.unitPriceNet,
                  vatRate: line.vatRate,
                  vatAmount: -line.vatAmount,
                  totalGross: -line.totalGross
                }))
          }
        }
      });
      return { invoice, created: true };
    });
  } catch (err) {
    if (!opts.refundId || !isUniqueViolation(err)) throw err;
    const winner = await findByRefund(opts.refundId);
    if (winner) return winner;
    throw err;
  }
  if (!result.created) return result.invoice;

  await logAccountingAudit({
    action: 'invoice.cancelled',
    entityType: 'invoice',
    entityId: result.invoice.id,
    after: {
      creditNote: result.invoice.invoiceNumber,
      originalInvoice: original.invoiceNumber,
      refundId: opts.refundId ?? null,
      totalGross: result.invoice.totalGross
    }
  });

  return result.invoice;
}

/** GİB başarıyla gönderilmiş / imzalanmış faturalarda tarih düzeltilemez */
export function canEditInvoiceIssuedAt(
  gibStatus: string | null | undefined
): boolean {
  const s = (gibStatus ?? '').trim();
  if (!s || s === '—' || s === 'none') return true;
  return (
    s === 'failed' ||
    s === 'rejected' ||
    s === 'skipped' ||
    s === 'pending' ||
    s === 'draft'
  );
}

/**
 * Admin: fatura issuedAt düzeltmesi (GEÇİŞ penceresine taşımak için).
 * Yalnızca GİB status draft/error/none iken.
 */
export async function updateInvoiceIssuedAt(params: {
  invoiceId: string;
  issuedAt: Date;
  actorId?: string | null;
}): Promise<{ id: string; issuedAt: Date }> {
  await ensureDbConnection();

  const invoice = await prisma.invoice.findUnique({
    where: { id: params.invoiceId },
    select: { id: true, issuedAt: true, metadata: true, eInvoiceUuid: true }
  });
  if (!invoice) {
    throw new Error('Fatura bulunamadı');
  }

  const einv = readEInvoiceMeta(invoice.metadata);
  const gibStatus =
    einv.status ?? (invoice.eInvoiceUuid ? 'submitted' : undefined);
  if (!canEditInvoiceIssuedAt(gibStatus)) {
    throw new Error(
      'GİB’e gönderilmiş veya onaylı faturada tarih değiştirilemez'
    );
  }

  if (Number.isNaN(params.issuedAt.getTime())) {
    throw new Error('Geçersiz fatura tarihi');
  }

  const updated = await prisma.invoice.update({
    where: { id: params.invoiceId },
    data: { issuedAt: params.issuedAt },
    select: { id: true, issuedAt: true }
  });

  await logAccountingAudit({
    action: 'invoice.issuedAt.updated',
    entityType: 'invoice',
    entityId: invoice.id,
    actorId: params.actorId,
    actorRole: 'admin',
    before: { issuedAt: invoice.issuedAt.toISOString() },
    after: { issuedAt: updated.issuedAt.toISOString() }
  });

  return updated;
}
