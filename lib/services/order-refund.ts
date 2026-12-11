import { after } from 'next/server';
import { ensureDbConnection, prisma } from '@/lib/db/prisma';
import {
  RefundRejectedError,
  executeRefund,
  finalizeFailed,
  handoffToBankRefund,
  NOT_SENT_ERROR_CODES,
  NO_BANK_FALLBACK_ERROR_CODES,
  openTicketRefund
} from '@/lib/payments/refunds';

export type RefundMode = 'full' | 'tickets_only' | 'partial';

export type ProcessOrderRefundParams = {
  orderId: string;
  reason?: string;
  /** Kısmi iade — sadece bu biletler; boşsa tümü */
  ticketIds?: string[];
  /** Parasız iptal (stok + bilet); para iadesi yok */
  cancelOnly?: boolean;
  /** Kart iadesi başarısızsa banka talebi oluşturulsun */
  fallbackBankRefund?: boolean;
  bankDetails?: {
    accountHolder: string;
    iban: string;
  };
  actorId?: string | null;
  /** Denetim için rol (admin, organizer, system) */
  actorRole?: string | null;
};

export type ProcessOrderRefundResult = {
  ok: boolean;
  message: string;
  mode?: RefundMode;
  providerRefundId?: string;
  bankRefundRequestId?: string;
  needsBankRefund?: boolean;
  /** GÖREV 02 — iade defteri satırı */
  refundId?: string;
  outcome?: 'succeeded' | 'failed' | 'unknown' | 'manual_review';
};

async function restoreTicketStockForTickets(
  ticketTypeIds: string[],
  tx: {
    ticketType: {
      update: (args: {
        where: { id: string };
        data: { sold: { decrement: number } };
      }) => Promise<unknown>;
    };
  } = prisma
): Promise<void> {
  const counts = new Map<string, number>();
  for (const id of ticketTypeIds) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const [ticketTypeId, n] of counts) {
    await tx.ticketType.update({
      where: { id: ticketTypeId },
      data: { sold: { decrement: n } }
    });
  }
}

/**
 * Tam / kısmi iade veya parasız bilet iptali.
 * PSP (iyzico…) refund → bilet durumu → stok → muhasebe + e-posta.
 */
export async function processOrderRefund(
  params: ProcessOrderRefundParams
): Promise<ProcessOrderRefundResult> {
  await ensureDbConnection();

  const order = await prisma.order.findFirst({
    where: { id: params.orderId, deletedAt: null },
    include: {
      purchasedTickets: {
        where: { deletedAt: null },
        select: {
          id: true,
          status: true,
          ticketTypeId: true,
          seatUnitId: true
        }
      },
      items: true,
      user: { select: { displayName: true } }
    }
  });

  if (!order) throw new Error('Sipariş bulunamadı');
  if (order.status !== 'paid') {
    throw new Error('Yalnızca ödenmiş siparişler iade/iptal edilebilir');
  }

  const selectedIds = params.ticketIds?.filter(Boolean) ?? [];
  const targets =
    selectedIds.length > 0
      ? order.purchasedTickets.filter((t) => selectedIds.includes(t.id))
      : order.purchasedTickets.filter((t) => t.status === 'VALID' || t.status === 'USED');

  if (targets.length === 0) {
    throw new Error('İade edilecek geçerli bilet yok');
  }

  const usedBlocked = targets.some((t) => t.status === 'USED');
  if (usedBlocked && !params.cancelOnly) {
    // USED iadesi admin override ile cancelOnly veya açıkça ticket seçimi gerektirir
    // Politika: USED için para iadesi varsayılan kapalı — cancelOnly veya partial VALID
    const onlyUsed = targets.every((t) => t.status === 'USED');
    if (onlyUsed) {
      throw new Error(
        'Kullanılmış biletler için para iadesi kapalı. Parasız iptal veya admin override kullanın.'
      );
    }
  }

  const refundableTargets = targets.filter((t) => t.status === 'VALID');
  const cancelTargets = params.cancelOnly
    ? targets.filter((t) => t.status === 'VALID' || t.status === 'USED')
    : refundableTargets;

  if (cancelTargets.length === 0) {
    throw new Error('İşlenecek bilet yok');
  }

  const allActive = order.purchasedTickets.filter(
    (t) => t.status === 'VALID' || t.status === 'USED'
  );
  const partial = cancelTargets.length < allActive.length;

  // Tutar burada hesaplanmaz: iade defteri (openTicketRefund) tahsil edilen
  // tutar ve önceki iadelere göre sınırlı tutarı hesaplar. Eski hesap
  // (total × seçilen / kalan aktif) ikinci kısmi iadede fazla iade üretiyordu.
  const hasMoney = order.total > 0;

  const providerName = order.paymentProvider;

  // ── Parasız iptal ────────────────────────────────────────────
  if (params.cancelOnly || !hasMoney || providerName === 'invitation') {
    await prisma.$transaction(async (tx) => {
      await tx.purchasedTicket.updateMany({
        where: { id: { in: cancelTargets.map((t) => t.id) } },
        data: { status: 'CANCELLED', deletedAt: new Date() }
      });
      await restoreTicketStockForTickets(
        cancelTargets.map((t) => t.ticketTypeId),
        tx
      );
      const remaining = await tx.purchasedTicket.count({
        where: {
          orderId: order.id,
          deletedAt: null,
          status: { in: ['VALID', 'USED'] }
        }
      });
      if (remaining === 0) {
        await tx.order.update({
          where: { id: order.id },
          data: { status: 'cancelled' }
        });
      }
    });
    return {
      ok: true,
      message: `${cancelTargets.length} bilet iptal edildi (para iadesi yok)`,
      mode: 'tickets_only'
    };
  }

  // ── PSP iade (GÖREV 02: iade defteri) ─────────────────────────
  // Satır kilidi + açık iade kontrolü + tutar sınırı + bilet sahiplenmesi tek
  // transaction'da (openTicketRefund); PSP çağrısı kilit dışında (executeRefund).
  const claimIds = cancelTargets.map((t) => t.id);
  let refundRow: Awaited<ReturnType<typeof openTicketRefund>>;
  try {
    refundRow = await openTicketRefund({
      orderId: order.id,
      ticketIds: claimIds,
      reason: params.reason,
      requestedBy: params.actorId ?? null,
      requestedByRole: params.actorRole ?? 'admin'
    });
  } catch (err) {
    if (err instanceof RefundRejectedError) return { ok: false, message: err.message };
    throw err;
  }

  const exec = await executeRefund(refundRow.id, {
    actorId: params.actorId,
    actorRole: params.actorRole ?? 'admin',
    finalizeOnFailure: false
  });

  let providerRefundId: string | undefined;
  let bankRefundRequestId: string | undefined;

  if (exec.outcome === 'manual_review') {
    // Bazı kırılımlar iade edildi, biri başarısız: para kısmen döndü.
    return {
      ok: false,
      message:
        'İade kısmen gerçekleşti (bazı ödeme kırılımları iade edildi). Tekrar denemeyin: kalan tutarı iyzico panelinden veya banka iadesiyle tamamlayıp İade işlemleri › Finansal inceleme bölümünden kanıtla sonuçlandırın.',
      refundId: refundRow.id,
      outcome: 'manual_review'
    };
  }

  if (exec.outcome === 'unknown') {
    // Para iade edilmiş olabilir: biletler sahiplenilmiş kalır, tekrar
    // GÖNDERİLMEZ. Admin iyzico panelinden doğrulayıp sonuçlandırır.
    return {
      ok: false,
      message:
        'İade sonucu belirsiz (yanıt alınamadı). Tekrar denemeyin: iyzico panelinden doğrulayıp İade işlemleri › Finansal inceleme bölümünden sonuçlandırın.',
      refundId: refundRow.id,
      outcome: 'unknown'
    };
  }

  if (exec.outcome === 'failed') {
    // İstek hiç gönderilmediyse (kırılım bilinmiyor, kart iadesi kapalı vb.) banka yolu doğaldır
    const providerLacksRefund = NOT_SENT_ERROR_CODES.has(exec.errorCode ?? '');
    const blockBank = NO_BANK_FALLBACK_ERROR_CODES.has(exec.errorCode ?? '');
    const wantsBank =
      !blockBank && (providerLacksRefund || params.fallbackBankRefund || Boolean(params.bankDetails));
    if (blockBank) {
      await finalizeFailed(refundRow.id, { errorCode: exec.errorCode, error: exec.error }, ['processing']);
      return {
        ok: false,
        message: `${exec.error ?? 'Sağlayıcı iade geçmişi doğrulanamadı'}. Banka iadesine otomatik düşülmedi; iyzico panelinden kontrol edip manuel inceleyin.`,
        refundId: refundRow.id,
        outcome: 'failed'
      };
    }
    if (wantsBank && params.bankDetails?.iban && params.bankDetails.accountHolder) {
      bankRefundRequestId =
        (await handoffToBankRefund({
          refundId: refundRow.id,
          bankDetails: params.bankDetails,
          actorId: params.actorId,
          partial
        })) ?? undefined;
      if (!bankRefundRequestId) {
        return { ok: false, message: 'İade kaydı beklenmedik durumda; finansal inceleme kuyruğunu kontrol edin' };
      }
    } else {
      await finalizeFailed(refundRow.id, { errorCode: exec.errorCode, error: exec.error }, ['processing']);
      return {
        ok: false,
        message: wantsBank
          ? 'Kart iadesi yapılamadı. Banka iadesi için IBAN ve hesap sahibi gerekli.'
          : exec.error ?? 'Ödeme iadesi başarısız',
        needsBankRefund: true,
        refundId: refundRow.id,
        outcome: 'failed'
      };
    }
  } else {
    providerRefundId = exec.providerRefundId;
  }

  // Sipariş sonrası muhasebe/mail — `after()` ile HTTP cevabından sonra da
  // fonksiyon bu iş bitene kadar canlı tutulur (bkz. lib/services/orders.ts).
  after(async () => {
    if (!partial) {
      try {
        const { processOrderRefundAccounting } = await import('@/lib/accounting/refund');
        await processOrderRefundAccounting(order.id);
      } catch (err) {
        console.error('[accounting] refund', order.id, err);
      }
    } else {
      // Kısmi: credit note tutarı için metadata ile dene (tam zincir yerine fatura notu)
      try {
        const { createCreditNoteForRefund } = await import('@/lib/accounting/invoice');
        const credit = await createCreditNoteForRefund(order.id, {
          refundId: refundRow.id,
          amount: refundRow.amountMinor / 100
        });
        if (credit) {
          const { submitInvoiceToGib } = await import('@/lib/accounting/einvoice');
          await submitInvoiceToGib({ invoiceId: credit.id });
        }
      } catch (err) {
        console.error('[accounting] partial credit note', order.id, err);
      }
    }

    try {
      const { sendRefundNotificationEmail } = await import('@/lib/email/send-refund-email');
      await sendRefundNotificationEmail(order.id, params.reason);
    } catch (err) {
      console.error('[email] refund', order.id, err);
    }
  });

  const parts = [
    `${cancelTargets.length} bilet iade edildi`,
    providerRefundId ? `PSP: ${providerRefundId}` : null,
    bankRefundRequestId ? 'Banka iade talebi oluşturuldu' : null
  ].filter(Boolean);

  return {
    ok: true,
    message: parts.join(' · '),
    mode: partial ? 'partial' : 'full',
    providerRefundId,
    bankRefundRequestId,
    needsBankRefund: Boolean(bankRefundRequestId),
    refundId: refundRow.id,
    outcome: bankRefundRequestId ? 'failed' : 'succeeded'
  };
}

/** Geriye uyumluluk — eski requestOrderRefund */
export async function requestOrderRefund(params: {
  orderId: string;
  reason?: string;
}): Promise<{ ok: boolean; message: string }> {
  return processOrderRefund({
    orderId: params.orderId,
    reason: params.reason,
    fallbackBankRefund: false
  });
}
