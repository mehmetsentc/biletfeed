import { after } from 'next/server';
import { ensureDbConnection, prisma } from '@/lib/db/prisma';
import {
  RefundRejectedError,
  executeRefund,
  finalizeFailed,
  handoffToBankRefund,
  markRefundManualReview,
  NOT_SENT_ERROR_CODES,
  NO_BANK_FALLBACK_ERROR_CODES,
  openTicketRefund,
  verifyProviderRefundHistory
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

/**
 * R4 — Parasız iptal (cancelOnly) tek transaction'da:
 *  - sipariş satırı `FOR UPDATE` ile kilitlenir (iade sahiplenmesi
 *    `openTicketRefund` aynı kilidi alır → ikisi sıralanır);
 *  - yalnızca VALID/USED ve silinmemiş biletler CANCELLED'a geçer (koşullu);
 *  - hedeflerden biri bu arada iade için sahiplenildiyse / iptal edildiyse
 *    işlem tümüyle reddedilir (kısmi iptal yok);
 *  - stok yalnızca gerçekten geçiş yapan biletler için, bir kez geri eklenir.
 * Dönüş: iptal edilen bilet sayısı.
 */
export async function cancelTicketsWithoutRefund(params: {
  orderId: string;
  ticketIds: string[];
  /** Ücretli siparişte admin parasız iptali: aynı transaction'da denetim kaydı */
  audit?: { actorId: string | null; actorRole: string; reason: string; orderTotal: number };
}): Promise<number> {
  const ids = [...new Set(params.ticketIds)];
  if (ids.length === 0) throw new RefundRejectedError('no_tickets', 'İşlenecek bilet yok');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${params.orderId}::uuid FOR UPDATE`;
    const fresh = await tx.order.findUnique({
      where: { id: params.orderId },
      select: { status: true, deletedAt: true }
    });
    if (!fresh || fresh.deletedAt || fresh.status !== 'paid') {
      throw new RefundRejectedError('order_not_paid', 'Yalnızca ödenmiş siparişler iptal edilebilir');
    }
    const rows = await tx.purchasedTicket.findMany({
      where: {
        id: { in: ids },
        orderId: params.orderId,
        deletedAt: null,
        status: { in: ['VALID', 'USED'] }
      },
      select: { id: true, ticketTypeId: true, status: true }
    });
    if (rows.length !== ids.length) {
      throw new RefundRejectedError(
        'tickets_not_cancellable',
        'Seçilen biletlerden biri iade sürecinde, iade edilmiş veya zaten iptal edilmiş; iptal yapılmadı'
      );
    }
    const moved = await tx.purchasedTicket.updateMany({
      where: { id: { in: ids }, deletedAt: null, status: { in: ['VALID', 'USED'] } },
      data: { status: 'CANCELLED', deletedAt: new Date() }
    });
    if (moved.count !== rows.length) {
      // Kilit altında olmamalı; yine de yarım iptal bırakma (rollback)
      throw new RefundRejectedError('tickets_not_cancellable', 'Bilet durumu değişti; iptal yapılmadı');
    }
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.ticketTypeId, (counts.get(r.ticketTypeId) ?? 0) + 1);
    for (const [ticketTypeId, n] of counts) {
      await tx.ticketType.update({ where: { id: ticketTypeId }, data: { sold: { decrement: n } } });
    }
    const remaining = await tx.purchasedTicket.count({
      where: { orderId: params.orderId, deletedAt: null, status: { in: ['VALID', 'USED'] } }
    });
    if (remaining === 0) {
      await tx.order.update({ where: { id: params.orderId }, data: { status: 'cancelled' } });
    }
    if (params.audit) {
      const { logAccountingAudit } = await import('@/lib/accounting/audit');
      await logAccountingAudit(
        {
          action: 'order.paid_tickets_cancelled_without_refund',
          entityType: 'order',
          entityId: params.orderId,
          actorId: params.audit.actorId,
          actorRole: params.audit.actorRole,
          before: { tickets: rows.map((r) => ({ id: r.id, status: r.status })) },
          after: {
            ticketIds: rows.map((r) => r.id),
            status: 'CANCELLED',
            reason: params.audit.reason,
            orderTotal: params.audit.orderTotal,
            orderCancelled: remaining === 0
          }
        },
        tx
      );
    }
    return rows.length;
  });
}

/**
 * Para iadesi KESİNLEŞTİKTEN sonra muhasebe ters kayıtları (tek yer). Kart
 * iadesinde `succeeded` sonrası, banka iadesinde yalnızca EFT `completed`
 * geçişinde çağrılır; banka devrinde ÇAĞRILMAZ.
 *
 * RC muhasebe: iade bir `payment_refunds` satırına bağlıysa muhasebe kalıcı
 * iş (`accounting_jobs`, `refund:<paymentRefundId>`) olarak çalışır — iade
 * başına tek iade faturası, tutar iade tutarı kadar; tam iadede orijinal
 * e-belge iptali + bekleyen hakediş iptali + gelir ters kaydı. Hata iş
 * satırına yazılır ve cron yeniden dener; sonuç bilinmeyen e-belge yeniden
 * gönderilmez (manual_review). İş başarıyla bitmediyse bu fonksiyon hata
 * fırlatır (çağıran "muhasebe tamamlandı" işaretlemesin).
 *
 * İade satırı olmayan bağımsız EFT talebinde (createBankRefundRequest) iş
 * açılamaz: yalnız iade tutarı kadar iade faturası (DB) kesilir, tam iadede
 * hakediş/gelir/mutabakat ters kaydı yapılır; e-belgesi admin'den gönderilir.
 *
 * Ardından hakediş düzeltmesi inceleme kuyruğuna yazılır (idempotent anahtar).
 */
export async function runRefundAccounting(params: {
  orderId: string;
  partial: boolean;
  /** Tekillik anahtarı (refund:<id> | bank:<id>) — hakediş düzeltmesi için */
  refundKey: string;
  refundedMinor: number;
  /** Bağlı `payment_refunds` satırı (kart iadesi veya karttan devredilen EFT) */
  paymentRefundId?: string | null;
}): Promise<void> {
  if (params.paymentRefundId) {
    const { runRefundAccountingNow } = await import('@/lib/accounting/jobs');
    const r = await runRefundAccountingNow(
      { id: params.paymentRefundId, orderId: params.orderId },
      params.refundKey.startsWith('bank:') ? 'bank_refund_completed' : 'refund'
    );
    if (!r || r.status !== 'succeeded') {
      throw new Error(
        `İade muhasebe işi tamamlanmadı (${r?.status ?? 'iş yok'}${r?.reason ? `: ${r.reason}` : ''}); muhasebe işleri listesine bakın`
      );
    }
  } else {
    const { createCreditNoteForRefund } = await import('@/lib/accounting/invoice');
    await createCreditNoteForRefund(params.orderId, { amount: params.refundedMinor / 100 });
    if (!params.partial) {
      const { cancelPayoutsForOrder } = await import('@/lib/accounting/commission');
      const { reverseRevenueForOrder } = await import('@/lib/accounting/revenue');
      const { markReconciliationRefunded } = await import('@/lib/accounting/reconciliation');
      await cancelPayoutsForOrder(params.orderId, 'order_refund');
      await reverseRevenueForOrder(params.orderId);
      await markReconciliationRefunded(params.orderId);
    }
  }
  // Hakediş düzeltmesi → inceleme kuyruğu (kısmi iade; tam iadede bekleyen
  // hakediş yukarıda iptal edildiğinden yalnızca ÖDENMİŞ hakediş kaydedilir).
  // Otomatik geri alma / banka tahsilatı yok.
  const { recordPayoutRefundAdjustment } = await import('@/lib/accounting/commission');
  await recordPayoutRefundAdjustment({
    orderId: params.orderId,
    refundKey: params.refundKey,
    refundedMinor: params.refundedMinor
  });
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
    // R7 — Ücretli (tahsilatlı) sipariş: parasız iptal yalnızca admin, açık
    // gerekçe ve denetim kaydıyla. Organizatör ücretli bileti iade/inceleme
    // akışına yönlendirilir. Davetiye, baskı ve gerçekten ücretsiz biletler
    // (toplam 0 veya sağlayıcı `invitation`) parasız iptal edilebilir.
    const paidMoneyOrder = hasMoney && providerName !== 'invitation';
    let audit: Parameters<typeof cancelTicketsWithoutRefund>[0]['audit'];
    if (paidMoneyOrder) {
      if (params.actorRole !== 'admin') {
        return {
          ok: false,
          message:
            'Ücretli biletler parasız iptal edilemez. Lütfen iade talebi oluşturun; talep yetkili inceleme sonrası iade akışıyla sonuçlandırılır.'
        };
      }
      const reason = params.reason?.trim() ?? '';
      if (reason.length < 5) {
        return {
          ok: false,
          message: 'Ücretli biletin parasız iptali için açık bir gerekçe zorunludur (en az 5 karakter).'
        };
      }
      audit = { actorId: params.actorId ?? null, actorRole: 'admin', reason, orderTotal: order.total };
    }
    try {
      const cancelled = await cancelTicketsWithoutRefund({
        orderId: order.id,
        ticketIds: cancelTargets.map((t) => t.id),
        audit
      });
      return {
        ok: true,
        message: `${cancelled} bilet iptal edildi (para iadesi yok)`,
        mode: 'tickets_only'
      };
    } catch (err) {
      if (err instanceof RefundRejectedError) return { ok: false, message: err.message };
      throw err;
    }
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
    if (err instanceof RefundRejectedError) {
      if (err.manualReview) {
        // Para hareketi yok, bilet sahiplenilmedi; inceleme izi bırakılır
        try {
          const { logAccountingAudit } = await import('@/lib/accounting/audit');
          await logAccountingAudit({
            action: 'refund.manual_review_required',
            entityType: 'order',
            entityId: order.id,
            actorId: params.actorId ?? null,
            actorRole: params.actorRole ?? 'admin',
            after: { code: err.code, message: err.message, ticketIds: claimIds }
          });
        } catch (auditErr) {
          console.error('[refund] manual review audit', order.id, auditErr);
        }
        return { ok: false, message: err.message, outcome: 'manual_review' };
      }
      return { ok: false, message: err.message };
    }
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
      // EFT güvenliği: kart iadesi kapalı/gönderilmemiş olsa bile sağlayıcıdaki
      // iade/iptal geçmişi (panel dahil) doğrulanmadan banka iadesi açılmaz.
      // Doğrulanamazsa iade manuel incelemeye alınır (biletler sahiplenilmiş
      // kalır; yeni iade ve EFT açılamaz).
      const history = await verifyProviderRefundHistory(refundRow);
      if (!history.ok) {
        await markRefundManualReview(refundRow.id, {
          errorCode: 'PROVIDER_HISTORY_UNVERIFIED',
          error: history.error,
          actorId: params.actorId,
          actorRole: params.actorRole ?? 'admin'
        });
        return {
          ok: false,
          message: `${history.error}. Banka iadesi otomatik açılmadı; iade manuel incelemeye alındı. Sağlayıcı panelinden kontrol edip İade işlemleri › Finansal inceleme bölümünden sonuçlandırın.`,
          refundId: refundRow.id,
          outcome: 'manual_review'
        };
      }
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

  // Banka (EFT) talebi açıldıysa para iadesi henüz TAMAMLANMADI: biletler
  // girişe kapalı, ancak muhasebe (credit note, hakediş iptali) ve iade
  // e-postası EFT yetkili admin tarafından "completed" işaretlenince yapılır
  // (lib/services/bank-refund.ts → transitionBankRefundRequest).
  if (!bankRefundRequestId) {
    const refundedMinor = refundRow.amountMinor;
    // Sipariş sonrası muhasebe/mail — `after()` ile HTTP cevabından sonra da
    // fonksiyon bu iş bitene kadar canlı tutulur (bkz. lib/services/orders.ts).
    after(async () => {
      try {
        await runRefundAccounting({
          orderId: order.id,
          partial,
          refundKey: `refund:${refundRow.id}`,
          refundedMinor,
          paymentRefundId: refundRow.id
        });
      } catch (err) {
        console.error('[accounting] refund', order.id, err);
      }

      try {
        const { sendRefundNotificationEmail } = await import('@/lib/email/send-refund-email');
        await sendRefundNotificationEmail(order.id, params.reason);
      } catch (err) {
        console.error('[email] refund', order.id, err);
      }
    });
  }

  const parts = [
    `${cancelTargets.length} bilet iade edildi`,
    providerRefundId ? `PSP: ${providerRefundId}` : null,
    bankRefundRequestId
      ? 'Banka iade talebi oluşturuldu (biletler girişe kapatıldı; para iadesi EFT tamamlanınca kesinleşir)'
      : null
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
