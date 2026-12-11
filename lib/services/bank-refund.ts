import { ensureDbConnection, prisma } from '@/lib/db/prisma';
import type { BankRefundStatus, Prisma } from '@prisma/client';
import {
  hasAdminPermission,
  type AdminAccessContext,
  type AdminPermission
} from '@/lib/auth/admin-permissions';

/**
 * Banka (EFT) iade talebi aşamaları. Mevcut BankRefundStatus enum'una
 * eşlenir; ayrıntılı aşama `metadata.stage`'de tutulur (migration yok).
 *
 *   requested         → pending   talep açıldı (henüz incelenmedi)
 *   under_review      → pending   inceleniyor
 *   approved          → pending   yetkili onayladı (EFT hazırlanabilir)
 *   provider_unknown  → pending   sağlayıcı (kart) iade sonucu belirsiz: EFT GÖNDERİLEMEZ
 *   bank_pending      → pending   EFT bankaya verildi / sırada
 *   sent              → sent      banka "gönderildi" bildirdi
 *   completed         → completed para iadesi doğrulandı (yetkili admin + EFT referansı)
 *   accounting_done   → completed muhasebe ters kayıtları tamamlandı (sistem)
 *   cancelled         → cancelled
 *
 * Talebin açılması para iadesinin tamamlandığı anlamına GELMEZ: biletler
 * girişe kapanır, ancak sipariş "refunded" ve muhasebe (credit note, hakediş
 * iptali) yalnızca `completed` geçişinde yapılır.
 */
export const BANK_REFUND_STAGES = [
  'requested',
  'under_review',
  'approved',
  'provider_unknown',
  'bank_pending',
  'sent',
  'completed',
  'accounting_done',
  'cancelled'
] as const;
export type BankRefundStage = (typeof BANK_REFUND_STAGES)[number];

export const BANK_REFUND_STAGE_STATUS: Record<BankRefundStage, BankRefundStatus> = {
  requested: 'pending',
  under_review: 'pending',
  approved: 'pending',
  provider_unknown: 'pending',
  bank_pending: 'pending',
  sent: 'sent',
  completed: 'completed',
  accounting_done: 'completed',
  cancelled: 'cancelled'
};

/** İzin verilen geçişler. Geri dönüş (ör. completed→pending) YOK. */
export const BANK_REFUND_TRANSITIONS: Record<BankRefundStage, readonly BankRefundStage[]> = {
  requested: ['under_review', 'approved', 'provider_unknown', 'cancelled'],
  under_review: ['approved', 'provider_unknown', 'cancelled'],
  provider_unknown: ['under_review', 'cancelled'],
  approved: ['bank_pending', 'sent', 'cancelled'],
  bank_pending: ['sent', 'cancelled'],
  sent: ['completed'],
  completed: ['accounting_done'],
  accounting_done: [],
  cancelled: []
};

export const BANK_REFUND_STAGE_LABELS: Record<BankRefundStage, string> = {
  requested: 'Talep alındı',
  under_review: 'İnceleniyor',
  approved: 'Onaylandı',
  provider_unknown: 'Sağlayıcı sonucu belirsiz',
  bank_pending: 'Bankada bekliyor',
  sent: 'Banka gönderdi',
  completed: 'Para iadesi doğrulandı',
  accounting_done: 'Muhasebe tamamlandı',
  cancelled: 'İptal'
};

/** Aşama başına gereken admin yetkileri (para hareketi beyanı muhasebe yetkisi ister) */
export function bankRefundStagePermissions(to: BankRefundStage): AdminPermission[] {
  if (to === 'sent' || to === 'completed') return ['orders.refund', 'accounting.manage'];
  return ['orders.refund'];
}

export type BankRefundTransitionErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'invalid_transition'
  | 'conflict'
  | 'evidence_required'
  | 'system_only';

export class BankRefundTransitionError extends Error {
  readonly code: BankRefundTransitionErrorCode;
  constructor(code: BankRefundTransitionErrorCode, message: string) {
    super(message);
    this.name = 'BankRefundTransitionError';
    this.code = code;
  }
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function isStage(v: unknown): v is BankRefundStage {
  return typeof v === 'string' && (BANK_REFUND_STAGES as readonly string[]).includes(v);
}

/**
 * Satırın aşaması. metadata.stage durumla tutarlı değilse (eski kayıt) durumdan
 * türetilir: eski `pending` kayıtları admin tarafından açıldığı için `approved`.
 */
export function bankRefundStage(row: { status: BankRefundStatus; metadata: unknown }): BankRefundStage {
  const meta = asRecord(row.metadata).stage;
  if (isStage(meta) && BANK_REFUND_STAGE_STATUS[meta] === row.status) return meta;
  switch (row.status) {
    case 'sent':
      return 'sent';
    case 'completed':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'approved';
  }
}

export function canTransitionBankRefund(from: BankRefundStage, to: BankRefundStage): boolean {
  return BANK_REFUND_TRANSITIONS[from].includes(to);
}

/** Banka talebi açılışında yazılan başlangıç metadata'sı */
export function initialBankRefundMetadata(
  stage: BankRefundStage,
  extra: Record<string, unknown>,
  actorId: string | null
): Prisma.InputJsonValue {
  return {
    ...extra,
    stage,
    history: [{ to: stage, at: new Date().toISOString(), by: actorId }]
  } as Prisma.InputJsonValue;
}

export async function listBankRefundRequests(status?: BankRefundStatus) {
  await ensureDbConnection();
  const rows = await prisma.bankRefundRequest.findMany({
    where: status ? { status } : undefined,
    include: {
      order: {
        select: {
          id: true,
          total: true,
          paymentProvider: true,
          user: { select: { displayName: true, email: true } },
          event: { select: { title: true } }
        }
      }
    },
    orderBy: { createdAt: 'desc' },
    take: 100
  });
  return rows.map((r) => ({ ...r, stage: bankRefundStage(r) }));
}

export async function createBankRefundRequest(params: {
  orderId: string;
  amount: number;
  accountHolder: string;
  iban: string;
  reason?: string;
  requestedBy?: string | null;
}): Promise<string> {
  await ensureDbConnection();
  // Bağımsız talep: inceleme bekler (requested). Sonucu belirsiz / açık kart
  // iadesi varken EFT talebi açılmaz (çift ödeme riski).
  const { OPEN_REFUND_STATUSES, BANK_FALLBACK_CODE } = await import('@/lib/payments/refunds');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${params.orderId}::uuid FOR UPDATE`;
    const open = await tx.paymentRefund.count({
      where: {
        orderId: params.orderId,
        status: { in: OPEN_REFUND_STATUSES },
        NOT: { errorCode: BANK_FALLBACK_CODE }
      }
    });
    if (open > 0) {
      throw new Error(
        'Bu sipariş için sonuçlanmamış (belirsiz/incelemede) bir kart iadesi var; banka iadesi açılamaz'
      );
    }
    const row = await tx.bankRefundRequest.create({
      data: {
        orderId: params.orderId,
        amount: params.amount,
        accountHolder: params.accountHolder.trim(),
        iban: params.iban.replace(/\s+/g, '').toUpperCase(),
        reason: params.reason ?? null,
        requestedBy: params.requestedBy ?? null,
        status: 'pending',
        metadata: initialBankRefundMetadata('requested', {}, params.requestedBy ?? null)
      }
    });
    return row.id;
  });
}

/**
 * Banka iade talebi aşama geçişi — atomik ve yetki kontrollü.
 *  - Satır `FOR UPDATE` ile kilitlenir; geçiş BANK_REFUND_TRANSITIONS'a uymalı.
 *  - Güncelleme koşulludur (status + updatedAt); yarışta `conflict`.
 *  - `completed` için EFT referansı zorunlu; yalnızca bu geçişte sipariş
 *    (aktif bilet kalmadıysa) refunded olur ve muhasebe çalışır, ardından
 *    sistem `accounting_done`'a geçirir.
 *  - `accounting_done` yalnızca sistem tarafından verilir.
 */
export async function transitionBankRefundRequest(params: {
  id: string;
  to: BankRefundStage;
  actor: AdminAccessContext;
  paymentRef?: string;
  note?: string;
}): Promise<{ id: string; from: BankRefundStage; to: BankRefundStage; accountingDone?: boolean }> {
  await ensureDbConnection();
  if (params.to === 'accounting_done') {
    throw new BankRefundTransitionError(
      'system_only',
      'Muhasebe tamamlandı aşaması yalnızca sistem tarafından verilir'
    );
  }
  const missing = bankRefundStagePermissions(params.to).filter(
    (p) => !hasAdminPermission(params.actor, p)
  );
  if (missing.length > 0) {
    throw new BankRefundTransitionError('forbidden', `Bu işlem için yetki gerekli: ${missing.join(', ')}`);
  }
  const paymentRef = params.paymentRef?.trim() ?? '';
  if (params.to === 'completed' && paymentRef.length < 4) {
    throw new BankRefundTransitionError(
      'evidence_required',
      'Para iadesinin tamamlandığını işaretlemek için EFT/banka işlem referansı zorunludur'
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM bank_refund_requests WHERE id = ${params.id}::uuid FOR UPDATE`;
    const row = await tx.bankRefundRequest.findUnique({ where: { id: params.id } });
    if (!row) throw new BankRefundTransitionError('not_found', 'Banka iade talebi bulunamadı');
    const from = bankRefundStage(row);
    if (!canTransitionBankRefund(from, params.to)) {
      throw new BankRefundTransitionError(
        'invalid_transition',
        `Geçersiz geçiş: ${BANK_REFUND_STAGE_LABELS[from]} → ${BANK_REFUND_STAGE_LABELS[params.to]}`
      );
    }
    if (params.to === 'approved' || params.to === 'bank_pending' || params.to === 'sent') {
      // Siparişte sonucu belirsiz / incelemede kart iadesi varken EFT ilerletilmez
      const { OPEN_REFUND_STATUSES, BANK_FALLBACK_CODE } = await import('@/lib/payments/refunds');
      const open = await tx.paymentRefund.count({
        where: { orderId: row.orderId, status: { in: OPEN_REFUND_STATUSES }, NOT: { errorCode: BANK_FALLBACK_CODE } }
      });
      if (open > 0) {
        throw new BankRefundTransitionError(
          'invalid_transition',
          'Bu siparişte sonucu belirsiz/incelemede bir kart iadesi var; önce o sonuçlandırılmalı (EFT ilerletilmedi)'
        );
      }
    }
    const meta = asRecord(row.metadata);
    const history = Array.isArray(meta.history) ? meta.history : [];
    const now = new Date();
    const moved = await tx.bankRefundRequest.updateMany({
      where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
      data: {
        status: BANK_REFUND_STAGE_STATUS[params.to],
        paymentRef: paymentRef || undefined,
        processedBy: params.actor.userId,
        sentAt: params.to === 'sent' ? now : undefined,
        completedAt: params.to === 'completed' ? now : undefined,
        metadata: {
          ...meta,
          stage: params.to,
          history: [
            ...history,
            {
              from,
              to: params.to,
              at: now.toISOString(),
              by: params.actor.userId,
              ...(params.note ? { note: params.note.slice(0, 500) } : {})
            }
          ]
        } as Prisma.InputJsonValue
      }
    });
    if (moved.count !== 1) {
      throw new BankRefundTransitionError('conflict', 'Talep eşzamanlı olarak değişti; yeniden yükleyip tekrar deneyin');
    }

    let fullRefund = false;
    if (params.to === 'completed') {
      // Para iadesi artık kesin: aktif bilet kalmadıysa sipariş refunded
      const active = await tx.purchasedTicket.count({
        where: { orderId: row.orderId, deletedAt: null, status: { in: ['VALID', 'USED'] } }
      });
      fullRefund = active === 0;
      if (fullRefund) {
        await tx.order.updateMany({ where: { id: row.orderId, status: 'paid' }, data: { status: 'refunded' } });
        await tx.transaction.updateMany({ where: { orderId: row.orderId }, data: { status: 'refunded' } });
      }
      const ledgerId = typeof meta.paymentRefundId === 'string' ? meta.paymentRefundId : null;
      if (ledgerId) {
        await tx.paymentRefund.updateMany({
          where: { id: ledgerId },
          data: { resolvedAt: now, resolvedBy: params.actor.userId, resolutionNote: `bank_completed:${paymentRef}` }
        });
      }
    }
    const { logAccountingAudit } = await import('@/lib/accounting/audit');
    await logAccountingAudit(
      {
        action: `bank_refund.${params.to}`,
        entityType: 'bank_refund_request',
        entityId: row.id,
        actorId: params.actor.userId,
        actorRole: 'admin',
        before: { status: row.status, stage: from },
        after: {
          status: BANK_REFUND_STAGE_STATUS[params.to],
          stage: params.to,
          orderId: row.orderId,
          paymentRef: paymentRef || null
        }
      },
      tx
    );
    return { row, from, fullRefund };
  });

  if (params.to !== 'completed') return { id: params.id, from: result.from, to: params.to };

  // Muhasebe yalnızca bu tek completed geçişinde; hata olursa aşama completed kalır
  const meta = asRecord(result.row.metadata);
  const amountMinor =
    typeof meta.amountMinor === 'number' ? meta.amountMinor : Math.round(result.row.amount * 100);
  try {
    const { runRefundAccounting } = await import('@/lib/services/order-refund');
    await runRefundAccounting({
      orderId: result.row.orderId,
      partial: !result.fullRefund,
      refundKey: `bank:${result.row.id}`,
      refundedMinor: amountMinor,
      // Karttan devredilen EFT: iade satırına bağlı kalıcı muhasebe işi
      paymentRefundId: typeof meta.paymentRefundId === 'string' ? meta.paymentRefundId : null
    });
  } catch (err) {
    console.error('[bank-refund] accounting', result.row.id, err instanceof Error ? err.message : err);
    return { id: params.id, from: result.from, to: 'completed', accountingDone: false };
  }
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM bank_refund_requests WHERE id = ${params.id}::uuid FOR UPDATE`;
    const fresh = await tx.bankRefundRequest.findUniqueOrThrow({ where: { id: params.id } });
    if (bankRefundStage(fresh) !== 'completed') return;
    const m = asRecord(fresh.metadata);
    const history = Array.isArray(m.history) ? m.history : [];
    const at = new Date().toISOString();
    await tx.bankRefundRequest.updateMany({
      where: { id: fresh.id, status: 'completed', updatedAt: fresh.updatedAt },
      data: {
        metadata: {
          ...m,
          stage: 'accounting_done',
          accountingDoneAt: at,
          history: [...history, { from: 'completed', to: 'accounting_done', at, by: 'system' }]
        } as Prisma.InputJsonValue
      }
    });
  });
  return { id: params.id, from: result.from, to: 'completed', accountingDone: true };
}

export async function createOrganizerRefundRequest(params: {
  orderId: string;
  organizerId: string;
  reason?: string;
  ticketIds?: string[];
  requestedBy?: string | null;
}): Promise<string> {
  await ensureDbConnection();

  const order = await prisma.order.findFirst({
    where: {
      id: params.orderId,
      organizerId: params.organizerId,
      deletedAt: null,
      status: 'paid'
    }
  });
  if (!order) throw new Error('Sipariş bulunamadı veya iade edilemez');

  const existing = await prisma.orderRefundRequest.findFirst({
    where: { orderId: params.orderId, status: 'pending' }
  });
  if (existing) throw new Error('Bu sipariş için bekleyen iade talebi var');

  const row = await prisma.orderRefundRequest.create({
    data: {
      orderId: params.orderId,
      organizerId: params.organizerId,
      reason: params.reason ?? null,
      ticketIds: params.ticketIds ?? [],
      requestedBy: params.requestedBy ?? null,
      status: 'pending'
    }
  });
  return row.id;
}

export async function listOrganizerRefundRequests(opts?: {
  status?: 'pending' | 'approved' | 'rejected' | 'completed' | 'cancelled';
  organizerId?: string;
}) {
  await ensureDbConnection();
  return prisma.orderRefundRequest.findMany({
    where: {
      ...(opts?.status ? { status: opts.status } : {}),
      ...(opts?.organizerId ? { organizerId: opts.organizerId } : {})
    },
    include: {
      order: {
        select: {
          id: true,
          total: true,
          paymentProvider: true,
          status: true,
          user: { select: { displayName: true, email: true } },
          event: { select: { title: true } }
        }
      },
      organizer: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' },
    take: 100
  });
}

export async function reviewOrganizerRefundRequest(params: {
  id: string;
  approve: boolean;
  reviewNote?: string;
  /** Yetki servis katmanında da doğrulanır (rota unutsa bile) */
  actor: AdminAccessContext;
  bankDetails?: { accountHolder: string; iban: string };
}): Promise<{ ok: boolean; message: string }> {
  await ensureDbConnection();
  if (!hasAdminPermission(params.actor, 'orders.refund')) {
    throw new Error('İade talebini incelemek için yetkiniz yok');
  }
  const reviewedBy = params.actor.userId;

  if (!params.approve) {
    const rejected = await prisma.orderRefundRequest.updateMany({
      where: { id: params.id, status: 'pending' },
      data: {
        status: 'rejected',
        reviewNote: params.reviewNote ?? null,
        reviewedBy,
        reviewedAt: new Date()
      }
    });
    if (rejected.count !== 1) throw new Error('Talep bulunamadı veya işlenemez');
    return { ok: true, message: 'İade talebi reddedildi' };
  }

  // Atomik sahiplenme: aynı talep iki kez onaylanıp iki iade başlatılamaz
  const claimed = await prisma.orderRefundRequest.updateMany({
    where: { id: params.id, status: 'pending' },
    data: { status: 'approved', reviewedBy, reviewedAt: new Date() }
  });
  if (claimed.count !== 1) throw new Error('Talep bulunamadı veya işlenemez');
  const req = await prisma.orderRefundRequest.findUniqueOrThrow({ where: { id: params.id } });

  const { processOrderRefund } = await import('@/lib/services/order-refund');
  let result: Awaited<ReturnType<typeof processOrderRefund>>;
  try {
    result = await processOrderRefund({
      orderId: req.orderId,
      reason: req.reason ?? params.reviewNote ?? 'Organizatör iade talebi',
      ticketIds: req.ticketIds.length > 0 ? req.ticketIds : undefined,
      fallbackBankRefund: true,
      bankDetails: params.bankDetails,
      actorId: reviewedBy,
      actorRole: 'admin'
    });
  } catch (err) {
    // İade defterine hiçbir şey yazılmadı: talep yeniden incelenebilir
    await prisma.orderRefundRequest.updateMany({
      where: { id: req.id, status: 'approved' },
      data: { status: 'pending', reviewNote: err instanceof Error ? err.message.slice(0, 500) : 'İşlem başarısız' }
    });
    throw err;
  }

  // completed yalnızca para iadesi kesinleştiyse. Banka talebi açıldıysa
  // approved kalır (EFT tamamlanınca banka kuyruğundan kapanır). Defter
  // satırı oluşmadan reddedildiyse talep yeniden incelemeye döner.
  const next =
    result.ok && !result.bankRefundRequestId
      ? 'completed'
      : !result.ok && !result.refundId
        ? 'pending'
        : 'approved';
  await prisma.orderRefundRequest.updateMany({
    where: { id: req.id, status: 'approved' },
    data: { status: next, reviewNote: params.reviewNote ?? result.message }
  });

  return result;
}
