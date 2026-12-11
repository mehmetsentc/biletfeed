type PaymentAuditEvent =
  | 'callback_received'
  | 'callback_verified'
  | 'callback_amount_mismatch'
  | 'callback_fulfilled'
  | 'callback_failed'
  | 'capture_manual_review'
  | 'capture_refund_required'
  | 'capture_retry_later'
  | 'refund_succeeded'
  | 'refund_failed'
  | 'refund_unknown'
  | 'refund_blocked'
  | 'refund_manual_review'
  | 'reconciliation_paid_found';

export function logPaymentAudit(
  event: PaymentAuditEvent,
  data: Record<string, unknown>
): void {
  console.info(
    JSON.stringify({
      type: 'payment_audit',
      event,
      at: new Date().toISOString(),
      ...data
    })
  );
}
