/**
 * GÖREV 03 — Mutabakat bulgularının yönetimi ve REPAIR (doğrulanmış düzeltme).
 *
 * - Durum değişikliği (incelendi / çözüldü / yok sayıldı) her zaman denetim
 *   kaydı yazar (önce/sonra, admin, açıklama, kanıt).
 * - "Çözüldü" yalnızca kanıt referansıyla (sağlayıcı işlem no veya yetkili
 *   finansal belge no) kabul edilir; admin notu tek başına yetmez.
 * - REPAIR yalnızca `RECONCILIATION_REPAIR_ENABLED=true` iken, yazmaya izinli
 *   ortamda, admin'in tek tek seçtiği bulgu için ve İŞLEM ANINDA SAĞLAYICIDAN
 *   YENİDEN DOĞRULANARAK yapılır. Para hareketi (iade/iptal isteği) YOKTUR:
 *    · confirm_refund_from_provider: belirsiz iade, sağlayıcı iade kaydıyla
 *      (tutar eşleşmesi şartı) başarılı olarak kapatılır.
 *    · replay_capture_from_provider: kaybolmuş callback, sağlayıcıdan ödeme
 *      yeniden sorgulanıp mevcut tahsilat akışından (handleVerifiedPayment)
 *      geçirilir — callback ile aynı yol, aynı korumalar.
 */
import { randomUUID } from 'crypto';
import type { ProviderReconFindingStatus } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { isDatabaseWriteBlocked } from '@/lib/runtime/deployment-env';
import { isReconciliationRepairEnabled } from '@/lib/payments/financial-flags';
import { resolveRefundManually, RefundRejectedError } from '@/lib/payments/refunds';
import { handleVerifiedPayment } from '@/lib/payments/captures';
import { getPaymentProvider } from '@/lib/payments/provider';
import type { PaymentProvider, PaymentProviderName } from '@/lib/payments/types';
import { createIyzicoReconSource, type ReconSource } from './source';
import { isConfirmedStatus } from './engine';

export class FindingActionError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'FindingActionError';
  }
}

async function audit(params: {
  action: string;
  findingId: string;
  actorId: string | null;
  before: unknown;
  after: unknown;
}) {
  const { logAccountingAudit } = await import('@/lib/accounting/audit');
  await logAccountingAudit({
    action: params.action,
    entityType: 'provider_recon_finding',
    entityId: params.findingId,
    actorId: params.actorId,
    actorRole: params.actorId ? 'admin' : 'system',
    before: params.before,
    after: params.after
  }).catch((e) => console.error('[provider-recon] audit failed', e instanceof Error ? e.name : 'error'));
}

function snapshot(f: { status: string; resolutionNote: string | null; evidenceRef: string | null; resolvedBy: string | null }) {
  return { status: f.status, resolutionNote: f.resolutionNote, evidenceRef: f.evidenceRef, resolvedBy: f.resolvedBy };
}

export async function updateFindingStatus(params: {
  findingId: string;
  status: Exclude<ProviderReconFindingStatus, 'open'> | 'open';
  note: string;
  evidenceRef?: string | null;
  actorId: string;
}): Promise<void> {
  await ensureDbConnection();
  const note = params.note.trim();
  if (note.length < 5) throw new FindingActionError('note_required', 'Açıklama zorunlu (en az 5 karakter)');
  const evidence = params.evidenceRef?.trim() ?? '';
  if (params.status === 'resolved' && evidence.length < 4) {
    throw new FindingActionError(
      'evidence_required',
      'Çözüldü için kanıt referansı zorunlu (sağlayıcı işlem no veya yetkili finansal belge no)'
    );
  }
  const before = await prisma.providerReconFinding.findUnique({ where: { id: params.findingId } });
  if (!before) throw new FindingActionError('not_found', 'Bulgu bulunamadı');

  const resolved = params.status === 'resolved';
  const updated = await prisma.providerReconFinding.update({
    where: { id: before.id },
    data: {
      status: params.status,
      resolutionNote: note.slice(0, 1000),
      evidenceRef: evidence ? evidence.slice(0, 200) : before.evidenceRef,
      resolvedBy: resolved || params.status === 'ignored' ? params.actorId : null,
      resolvedAt: resolved || params.status === 'ignored' ? new Date() : null
    }
  });
  await audit({
    action: `recon.finding.${params.status}`,
    findingId: before.id,
    actorId: params.actorId,
    before: { ...snapshot(before), type: before.type, orderId: before.orderId, refundId: before.refundId, providerPaymentId: before.providerPaymentId },
    after: snapshot(updated)
  });
}

export type RepairAction = 'confirm_refund_from_provider' | 'replay_capture_from_provider';

export const REPAIRABLE: Record<string, RepairAction> = {
  refund_unknown_confirmed_at_provider: 'confirm_refund_from_provider',
  lost_callback: 'replay_capture_from_provider',
  capture_missing: 'replay_capture_from_provider',
  capture_on_cancelled_order: 'replay_capture_from_provider'
};

let sourceFactory: () => ReconSource = () => createIyzicoReconSource();
let providerFactory: (name: PaymentProviderName) => PaymentProvider = (n) => getPaymentProvider(n);
export function __setRepairDepsForTests(deps: {
  source?: (() => ReconSource) | null;
  provider?: ((name: PaymentProviderName) => PaymentProvider) | null;
}) {
  if (deps.source !== undefined) sourceFactory = deps.source ?? (() => createIyzicoReconSource());
  if (deps.provider !== undefined) providerFactory = deps.provider ?? ((n) => getPaymentProvider(n));
}

export async function repairFinding(params: { findingId: string; actorId: string; note: string }): Promise<{
  ok: boolean;
  action: RepairAction;
  outcome: string;
}> {
  if (!isReconciliationRepairEnabled()) {
    throw new FindingActionError('repair_disabled', 'Doğrulanmış düzeltme (REPAIR) kapalı');
  }
  if (isDatabaseWriteBlocked()) throw new FindingActionError('read_only', 'Bu ortam salt okunur');
  const note = params.note.trim();
  if (note.length < 5) throw new FindingActionError('note_required', 'Açıklama zorunlu (en az 5 karakter)');
  await ensureDbConnection();

  const finding = await prisma.providerReconFinding.findUnique({ where: { id: params.findingId } });
  if (!finding) throw new FindingActionError('not_found', 'Bulgu bulunamadı');
  if (finding.status === 'resolved' || finding.status === 'ignored') {
    throw new FindingActionError('closed', 'Bulgu kapalı');
  }
  const action = REPAIRABLE[finding.type];
  if (!action) throw new FindingActionError('not_repairable', 'Bu bulgu türü otomatik düzeltilemez; manuel inceleme gerekir');

  const runId = randomUUID();
  await prisma.providerReconRun.create({
    data: {
      id: runId,
      provider: finding.provider,
      mode: 'repair',
      scopeType: 'finding',
      scopeKey: `finding:${finding.id}`,
      scope: { findingId: finding.id, action },
      trigger: 'manual',
      startedBy: params.actorId
    }
  });

  let outcome = 'not_verified';
  let evidenceRef: string | null = null;
  let errorCode: string | null = null;
  try {
    if (action === 'confirm_refund_from_provider') {
      ({ outcome, evidenceRef } = await confirmRefund(finding.refundId, params.actorId, note));
    } else {
      outcome = await replayCapture(finding.orderId, finding.provider as PaymentProviderName);
      evidenceRef = finding.providerPaymentId;
    }
  } catch (err) {
    errorCode = err instanceof FindingActionError || err instanceof RefundRejectedError ? err.code : 'INTERNAL_ERROR';
    outcome = 'error';
  }

  const ok = outcome === 'refund_confirmed' || outcome === 'fulfilled' || outcome === 'already_recorded' || outcome === 'refund_required';
  await prisma.providerReconRun.update({
    where: { id: runId },
    data: { status: ok ? 'succeeded' : 'failed', finishedAt: new Date(), errorCode, summary: { action, outcome } }
  });
  if (ok) {
    await prisma.providerReconFinding.update({
      where: { id: finding.id },
      data: {
        status: 'resolved',
        resolvedBy: params.actorId,
        resolvedAt: new Date(),
        resolutionNote: `[repair:${action}:${outcome}] ${note}`.slice(0, 1000),
        evidenceRef: evidenceRef?.slice(0, 200) ?? finding.evidenceRef
      }
    });
  }
  await audit({
    action: `recon.repair.${action}`,
    findingId: finding.id,
    actorId: params.actorId,
    before: { ...snapshot(finding), type: finding.type, orderId: finding.orderId, refundId: finding.refundId },
    after: { outcome, errorCode, evidenceRef, runId, findingStatus: ok ? 'resolved' : finding.status }
  });
  if (errorCode) throw new FindingActionError(errorCode, `Düzeltme yapılamadı (${errorCode})`);
  return { ok, action, outcome };
}

/** İşlem anında sağlayıcıdan yeniden doğrula; tutar tam eşleşmezse kapatma */
async function confirmRefund(refundId: string | null, actorId: string, note: string) {
  if (!refundId) throw new FindingActionError('no_refund', 'Bulguda iade yok');
  const refund = await prisma.paymentRefund.findUnique({ where: { id: refundId } });
  if (!refund) throw new FindingActionError('no_refund', 'İade bulunamadı');
  if (refund.status === 'succeeded') return { outcome: 'refund_confirmed', evidenceRef: refund.providerRefundId };
  const details = await sourceFactory().paymentDetails(refund.orderId);
  const matched = details.flatMap((p) =>
    p.items.flatMap((it) => it.refunds.filter((r) => r.conversationId === refund.id && isConfirmedStatus(r.status)))
  );
  const sum = matched.reduce((s, r) => s + (r.amountMinor ?? 0), 0);
  if (!matched.length) throw new FindingActionError('not_at_provider', 'Sağlayıcıda iade kaydı bulunamadı');
  if (Math.abs(sum - refund.amountMinor) > 1) {
    throw new FindingActionError('amount_mismatch', 'Sağlayıcı iade tutarı yerel iade tutarıyla eşleşmiyor');
  }
  const ref = matched.map((r) => r.refundTxId).join(',');
  await resolveRefundManually({
    refundId: refund.id,
    outcome: 'succeeded',
    note: `Mutabakat: sağlayıcı raporlamasında doğrulandı. ${note}`,
    actorId,
    actorRole: 'admin',
    evidence: { providerReference: `iyzico-refund-tx:${ref}`, method: 'provider_api' }
  });
  return { outcome: 'refund_confirmed', evidenceRef: `iyzico-refund-tx:${ref}` };
}

async function replayCapture(orderId: string | null, providerName: PaymentProviderName): Promise<string> {
  if (!orderId) throw new FindingActionError('no_order', 'Bulguda sipariş yok');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, paymentSessionId: true } });
  if (!order?.paymentSessionId) throw new FindingActionError('no_session', 'Sağlayıcı oturum anahtarı yok; manuel inceleme gerekir');
  const provider = providerFactory(providerName);
  if (!provider.retrieveCheckoutStatus) throw new FindingActionError('unsupported', 'Sağlayıcı ödeme sorgusunu desteklemiyor');
  const status = await provider.retrieveCheckoutStatus({ id: order.id, paymentSessionId: order.paymentSessionId });
  if (!status || !status.valid || status.status !== 'paid' || status.orderId !== order.id) {
    throw new FindingActionError('not_paid_at_provider', 'Sağlayıcı ödemeyi doğrulamadı');
  }
  const res = await handleVerifiedPayment({ provider: providerName, verified: status, source: 'reconciliation' });
  return res.outcome;
}
