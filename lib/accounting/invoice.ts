import type { InvoiceType, Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { companyLegal } from '@/lib/config/company';
import { splitGrossAmount } from '@/lib/accounting/tax';
import { logAccountingAudit } from '@/lib/accounting/audit';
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

export async function createSaleInvoice(input: CreateSaleInvoiceInput) {
  const existing = await prisma.invoice.findFirst({
    where: { orderId: input.orderId, status: 'issued' }
  });
  if (existing) return existing;

  const tax = splitGrossAmount(input.totalGross);
  const type = resolveInvoiceType(input.buyerTaxNumber);
  const buyerKind = resolveBuyerInvoiceKind(input.buyerTaxNumber);
  // DB'de nihai tüketici için null tutulur; GİB katmanı 11111111111 kullanır.
  const storedTax =
    buyerKind === 'nihai_tuketici'
      ? null
      : (input.buyerTaxNumber?.replace(/\D/g, '') || null);

  const invoice = await prisma.$transaction(async (tx) => {
    const invoiceNumber = await allocateInvoiceNumber(tx);
    return tx.invoice.create({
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
  });

  await logAccountingAudit({
    action: 'invoice.issued',
    entityType: 'invoice',
    entityId: invoice.id,
    after: {
      invoiceNumber: invoice.invoiceNumber,
      orderId: input.orderId,
      totalGross: tax.totalGross
    }
  });

  return invoice;
}

export async function createCreditNoteForRefund(orderId: string) {
  const original = await prisma.invoice.findFirst({
    where: { orderId, status: 'issued', type: { not: 'credit_note' } },
    include: { lines: true }
  });
  if (!original) return null;


  const credit = await prisma.$transaction(async (tx) => {
    const invoiceNumber = await allocateInvoiceNumber(tx);
    return tx.invoice.create({
      data: {
        orderId,
        userId: original.userId,
        invoiceNumber,
        type: 'credit_note',
        status: 'issued',
        buyerName: original.buyerName,
        buyerTaxNumber: original.buyerTaxNumber,
        buyerTaxOffice: original.buyerTaxOffice,
        buyerAddress: original.buyerAddress,
        subtotalNet: -original.subtotalNet,
        vatRate: original.vatRate,
        vatAmount: -original.vatAmount,
        totalGross: -original.totalGross,
        currency: original.currency,
        metadata: {
          originalInvoiceId: original.id,
          originalInvoiceNumber: original.invoiceNumber
        },
        lines: {
          create: original.lines.map((line) => ({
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
  });

  await logAccountingAudit({
    action: 'invoice.cancelled',
    entityType: 'invoice',
    entityId: credit.id,
    after: {
      creditNote: credit.invoiceNumber,
      originalInvoice: original.invoiceNumber
    }
  });

  // GİB kredi notu / iptal — failSoft; sipariş iadesini engellemez
  try {
    const { submitInvoiceToGib } = await import('@/lib/accounting/einvoice');
    await submitInvoiceToGib({ invoiceId: credit.id });
  } catch {
    // ignore — audit submit içinde
  }

  return credit;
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
