import { after } from 'next/server';
import { ensureDbConnection, prisma } from '@/lib/db/prisma';
import { getPaymentProvider } from '@/lib/payments/provider';
import type { PaymentProviderName } from '@/lib/payments/types';
import { logAccountingAudit } from '@/lib/accounting/audit';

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
};

export type ProcessOrderRefundResult = {
  ok: boolean;
  message: string;
  mode?: RefundMode;
  providerRefundId?: string;
  bankRefundRequestId?: string;
  needsBankRefund?: boolean;
};

class RefundBusyError extends Error {}
class RefundHistoryError extends Error {}

/** İade sahiplenmesini geri al (PSP başarısız / eksik banka bilgisi). */
async function releaseRefundClaim(ticketIds: string[]): Promise<void> {
  await prisma.purchasedTicket.updateMany({
    where: { id: { in: ticketIds }, status: 'REFUNDED' },
    data: { status: 'VALID' }
  });
}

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

  const amountShare =
    order.total <= 0 || allActive.length === 0
      ? 0
      : Math.round((order.total * (cancelTargets.length / allActive.length)) * 100) /
        100;

  const providerName = order.paymentProvider;

  // ── Parasız iptal ────────────────────────────────────────────
  if (params.cancelOnly || amountShare <= 0 || providerName === 'invitation') {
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

  // ── PSP iade ─────────────────────────────────────────────────
  // Eşzamanlı iade isteği (çift tıklama, iki admin) aynı biletler için iki kez
  // PSP iadesi yapmasın: biletleri PSP çağrısından ÖNCE atomik olarak sahiplen.
  const claimIds = cancelTargets.map((t) => t.id);
  const claimedAll = await prisma
    .$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${order.id}::uuid FOR UPDATE`;
      // Para iadesi ön koşulu (sipariş kilidi altında): önceki iade/iptal geçmişi
      // yok. amountShare kalan aktif bilete göre hesaplanır; geçmiş varsa toplam
      // iade sipariş tutarını aşabilir. Kilit altında olduğu için aynı siparişe
      // eşzamanlı ikinci iade (farklı biletler) burada durur.
      const [historicTickets, priorBankRefunds] = await Promise.all([
        tx.purchasedTicket.count({
          where: {
            orderId: order.id,
            OR: [{ deletedAt: { not: null } }, { status: { notIn: ['VALID', 'USED'] } }]
          }
        }),
        tx.bankRefundRequest.count({ where: { orderId: order.id } })
      ]);
      if (historicTickets > 0 || priorBankRefunds > 0) throw new RefundHistoryError();
      const claimed = await tx.purchasedTicket.updateMany({
        where: { id: { in: claimIds }, status: 'VALID', deletedAt: null },
        data: { status: 'REFUNDED' }
      });
      // Hepsi alınamadıysa geri al (kısmi sahiplenme kalmasın)
      if (claimed.count !== claimIds.length) throw new RefundBusyError();
      return true;
    })
    .catch((err) => {
      if (err instanceof RefundBusyError) return false;
      if (err instanceof RefundHistoryError) return 'history' as const;
      throw err;
    });
  if (claimedAll === 'history') {
    return {
      ok: false,
      message:
        'Bu siparişte önceki iade/iptal kaydı var; iade tavanı güvenle hesaplanamadığı için otomatik para iadesi yapılmadı. Manuel inceleme gerekli.'
    };
  }
  if (!claimedAll) {
    return {
      ok: false,
      message: 'Bu biletler için başka bir iade işlemi sürüyor veya tamamlandı'
    };
  }
  const releaseClaim = () => releaseRefundClaim(claimIds);

  let providerRefundId: string | undefined;
  let needsBankRefund = false;

  if (providerName === 'free' || providerName === 'mock') {
    // local only
  } else {
    const paymentProvider = getPaymentProvider(
      providerName as PaymentProviderName
    );
    if (!paymentProvider.refundPayment) {
      needsBankRefund = true;
    } else if (!order.paymentId) {
      needsBankRefund = true;
    } else {
      let refundResult: Awaited<ReturnType<NonNullable<typeof paymentProvider.refundPayment>>>;
      // Kalıcı niyet kaydı: PSP çağrısı sırasında fonksiyon düşerse bile denemenin
      // izi kalır (biletler sahiplenilmiş kalır, ikinci gönderim yapılamaz).
      try {
        await logAccountingAudit({
          action: 'refund.attempt',
          entityType: 'order',
          entityId: order.id,
          actorId: params.actorId ?? null,
          actorRole: params.actorId ? 'admin' : 'system',
          after: { provider: providerName, amount: amountShare, ticketIds: claimIds, reason: params.reason ?? null }
        });
      } catch (err) {
        await releaseClaim();
        throw err;
      }
      try {
        refundResult = await paymentProvider.refundPayment({
          orderId: order.id,
          paymentId: order.paymentId,
          amount: amountShare,
          currency: 'TRY',
          reason: params.reason
        });
      } catch (err) {
        await releaseClaim();
        throw err;
      }
      if (!refundResult.uncertain) {
        await logAccountingAudit({
          action: refundResult.ok ? 'refund.provider_succeeded' : 'refund.provider_failed',
          entityType: 'order',
          entityId: order.id,
          actorId: params.actorId ?? null,
          actorRole: params.actorId ? 'admin' : 'system',
          after: {
            provider: providerName,
            amount: amountShare,
            ticketIds: claimIds,
            providerRefundId: refundResult.providerRefundId ?? null,
            error: refundResult.error ?? null
          }
        }).catch((err) => console.error('[refund] audit result', order.id, err));
      }
      if (!refundResult.ok && refundResult.uncertain) {
        // Para geçmiş olabilir: sahiplenme KORUNUR (yeniden deneme / banka
        // iadesi çift ödemeye yol açmasın). Finans ekibi iyzico panelinden
        // kontrol eder; kayıt audit log'da.
        await logAccountingAudit({
          action: 'refund.uncertain',
          entityType: 'order',
          entityId: order.id,
          actorId: params.actorId ?? null,
          actorRole: params.actorId ? 'admin' : 'system',
          after: {
            provider: providerName,
            amount: amountShare,
            ticketIds: claimIds,
            reason: params.reason ?? null,
            error: refundResult.error ?? null
          }
        }).catch((err) => console.error('[refund] audit uncertain', order.id, err));
        return {
          ok: false,
          message:
            refundResult.error ??
            'İade sonucu belirsiz; biletler kilitli tutuldu. iyzico panelinden kontrol edin.'
        };
      }
      if (!refundResult.ok && refundResult.blockFallback) {
        await releaseClaim();
        return {
          ok: false,
          message: refundResult.error ?? 'İade güvenlik kontrolünden geçmedi; manuel inceleme gerekli'
        };
      }
      if (!refundResult.ok) {
        if (params.fallbackBankRefund || params.bankDetails) {
          needsBankRefund = true;
        } else {
          await releaseClaim();
          return {
            ok: false,
            message: refundResult.error ?? 'Ödeme iadesi başarısız',
            needsBankRefund: true
          };
        }
      } else {
        providerRefundId = refundResult.providerRefundId;
      }
    }
  }

  let bankRefundRequestId: string | undefined;

  if (needsBankRefund) {
    if (!params.bankDetails?.iban || !params.bankDetails.accountHolder) {
      await releaseClaim();
      return {
        ok: false,
        message:
          'Kart iadesi yapılamadı. Banka iadesi için IBAN ve hesap sahibi gerekli.',
        needsBankRefund: true
      };
    }
    const bank = await prisma.bankRefundRequest.create({
      data: {
        orderId: order.id,
        amount: amountShare,
        accountHolder: params.bankDetails.accountHolder.trim(),
        iban: params.bankDetails.iban.replace(/\s+/g, '').toUpperCase(),
        reason: params.reason ?? null,
        requestedBy: params.actorId ?? null,
        status: 'pending',
        metadata: { provider: providerName, partial }
      }
    });
    bankRefundRequestId = bank.id;
  }

  await prisma.$transaction(async (tx) => {
    await tx.purchasedTicket.updateMany({
      where: { id: { in: cancelTargets.map((t) => t.id) } },
      data: { status: 'REFUNDED' }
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
        data: { status: 'refunded' }
      });
      await tx.transaction.updateMany({
        where: { orderId: order.id },
        data: { status: 'refunded' }
      });
    }
  });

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
        await createCreditNoteForRefund(order.id);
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
    needsBankRefund: Boolean(bankRefundRequestId)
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
