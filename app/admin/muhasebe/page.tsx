import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { maskEmail } from '@/lib/admin/pii';
import { AdminPageHeader, AdminSection, StatusPill, type StatusTone } from '@/components/admin/control-center/ui';
import { AdminTable, AdminTd, AdminTr } from '@/components/admin/control-center/data-table';
import {
  getAccountingSummary,
  getAccountingInvoices,
  getAccountingEmailDeliveries,
  getAccountingPayouts,
  getPayoutReviewSummary,
  getAccountingReconciliations,
  getAccountingAuditLogs,
  getAccountingOrganizersOverview,
  getAccountingExpenses,
  getAccountingInvoiceAlertCounts,
  getAccountingVatSummary,
  archiveLegacyGibInvoices
} from '@/lib/services/accounting-admin';
import { formatCompanyTaxLine } from '@/lib/config/company';
import Link from 'next/link';
import { adminHref } from '@/lib/config/domain';
import {
  InvoiceGibTable,
  type InvoiceGibRow
} from '@/components/admin/invoice-gib-table';
import {
  PayoutActionsTable,
  type PayoutActionRow
} from '@/components/admin/payout-actions-table';
import { AccountingExportButtons } from '@/components/admin/accounting-export-buttons';
import {
  AccountingExpensesPanel,
  type ExpenseRow
} from '@/components/admin/accounting-expenses-panel';
import {
  MuhasebeTabs,
  type MuhasebeTabKey
} from '@/components/admin/muhasebe-tabs';
import { readEInvoiceMeta } from '@/lib/accounting/einvoice/meta';
import {
  PAYOUT_REVIEW_CATEGORY_LABELS,
  PAYOUT_REVIEW_REASON_LABELS
} from '@/lib/accounting/payout-review';
import { classifyGibError } from '@/lib/accounting/einvoice/gib-errors';
import { evaluateGibSendEligibility } from '@/lib/accounting/einvoice/gib-send-guard';
import { getEInvoiceConfig } from '@/lib/accounting/einvoice/config';
import { describeParasutChannel } from '@/lib/accounting/einvoice/parasut/config';
import { resolveLifecycleStatus } from '@/lib/accounting/einvoice/lifecycle';
import { describeInvoiceLegalStatus } from '@/lib/accounting/einvoice/legal-status';
import {
  canEditInvoiceIssuedAt,
  suggestedDocumentType
} from '@/lib/accounting/invoice';

function money(amount: number, currency = 'TRY') {
  return `${currency === 'TRY' ? '₺' : currency + ' '}${amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`;
}

function toIssuedAtDateInput(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function parseMuhasebeTab(raw?: string): MuhasebeTabKey {
  if (
    raw === 'faturalar' ||
    raw === 'hakedis' ||
    raw === 'vergi' ||
    raw === 'operasyon' ||
    raw === 'izleme'
  ) {
    return raw;
  }
  return 'satis';
}

function toGibRows(
  invoices: Awaited<ReturnType<typeof getAccountingInvoices>>
): InvoiceGibRow[] {
  const parasut = describeParasutChannel();
  return invoices.map((inv) => {
    const einv = readEInvoiceMeta(inv.metadata);
    const gibStatus = einv.status ?? (inv.eInvoiceUuid ? 'submitted' : '—');
    const lastError = einv.lastError ?? null;
    const classified = classifyGibError(lastError);
    // Paraşüt kanalı: GİB GEÇİŞ / SMS engelleri uygulanmaz
    const eligibility = evaluateGibSendEligibility({
      issuedAt: inv.issuedAt,
      invoiceType: inv.type,
      buyerTaxNumber: inv.buyerTaxNumber,
      lastError
    });
    const isRetry =
      gibStatus === 'failed' ||
      gibStatus === 'rejected' ||
      Boolean(lastError);
    const canEdit = canEditInvoiceIssuedAt(
      gibStatus === '—' ? undefined : gibStatus
    );
    const suggested = suggestedDocumentType(inv.buyerTaxNumber);
    const lifecycle = resolveLifecycleStatus({
      invoiceStatus: inv.status,
      einvoice: einv,
      eInvoiceUuid: inv.eInvoiceUuid
    });
    const meta =
      inv.metadata && typeof inv.metadata === 'object' && !Array.isArray(inv.metadata)
        ? (inv.metadata as Record<string, unknown>)
        : {};

    const channelLabel = parasut.ready
      ? parasut.label
      : (eligibility.channelLabel ?? 'Paraşüt');
    // GİB geçmiş hataları gönderimi kilitlemesin — Paraşüt’e yeniden denenebilir
    const gibLegacyBlock =
      classified?.category === 'gecis_tarih' ||
      classified?.category === 'efatura_satici';
    const sendDisabled =
      inv.status === 'cancelled' ||
      (!parasut.ready && !eligibility.canSend);

    return {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      issuedAtLabel: inv.issuedAt.toLocaleDateString('tr-TR'),
      issuedAtDate: toIssuedAtDateInput(inv.issuedAt),
      buyerName: inv.buyerName,
      buyerTaxNumber: inv.buyerTaxNumber,
      eventTitle: inv.order.event?.title ?? '—',
      amountLabel: money(inv.totalGross, inv.currency),
      type: inv.type,
      suggestedType: suggested,
      status: inv.status,
      gibStatus,
      lifecycle,
      needsSmsSign: false,
      eInvoiceUuid: inv.eInvoiceUuid ?? einv.uuid ?? null,
      ettn: typeof einv.ettn === 'string' ? einv.ettn : null,
      envelopeUuid:
        typeof einv.envelopeUuid === 'string' ? einv.envelopeUuid : null,
      lastError: gibLegacyBlock ? null : lastError,
      phoneMasked: null,
      errorCategory: gibLegacyBlock ? null : (classified?.category ?? null),
      errorTitle: gibLegacyBlock ? null : (classified?.title ?? null),
      errorExplanation: gibLegacyBlock
        ? null
        : (classified?.explanation ?? null),
      sendDisabled,
      sendDisabledReason: sendDisabled
        ? inv.status === 'cancelled'
          ? 'Fatura iptal edilmiş'
          : (parasut.setupHint ?? eligibility.blockReason ?? null)
        : null,
      canEditIssuedAt: canEdit && inv.status !== 'cancelled',
      canEditDocumentType:
        canEdit &&
        inv.status !== 'cancelled' &&
        (inv.type === 'e_arsiv' || inv.type === 'e_fatura'),
      issuedOutsideGecis: false,
      gecisRangeLabel: null,
      isRetry,
      channelLabel,
      channelId: 'parasut',
      efaturaChannelReady: parasut.ready,
      mock: Boolean(einv.mock),
      ...describeInvoiceLegalStatus(inv),
      isCreditNote: inv.type === 'credit_note',
      originalInvoiceNumber:
        typeof meta.originalInvoiceNumber === 'string'
          ? meta.originalInvoiceNumber
          : null,
      subtotalNet: inv.subtotalNet,
      vatRate: inv.vatRate,
      vatAmount: inv.vatAmount,
      totalGross: inv.totalGross,
      currency: inv.currency,
      lines: inv.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPriceNet: l.unitPriceNet,
        vatRate: l.vatRate,
        vatAmount: l.vatAmount,
        totalGross: l.totalGross
      }))
    };
  });
}

function toPayoutRows(
  payouts: Awaited<ReturnType<typeof getAccountingPayouts>>
): PayoutActionRow[] {
  return payouts.map((p) => ({
    id: p.id,
    organizerName: p.organizer.name,
    eventTitle: p.event.title,
    grossLabel: money(p.grossAmount, p.currency),
    commissionLabel: money(p.commissionAmount, p.currency),
    netLabel: money(p.netAmount, p.currency),
    status: p.status,
    paymentRef: p.paymentRef,
    orderStatus: p.order.status,
    paymentProvider: p.order.paymentProvider,
    reviewCategory: p.review.category,
    reviewLabel: PAYOUT_REVIEW_CATEGORY_LABELS[p.review.category],
    reviewReasons: p.review.reasons.map((r) => PAYOUT_REVIEW_REASON_LABELS[r])
  }));
}

function toExpenseRows(
  expenses: Awaited<ReturnType<typeof getAccountingExpenses>>
): ExpenseRow[] {
  return expenses.map((e) => ({
    id: e.id,
    category: e.category,
    description: e.description,
    amountLabel: money(e.amount, e.currency),
    vatLabel: money(e.vatAmount, e.currency),
    eventTitle: e.event?.title ?? '—',
    organizerName: e.organizer?.name ?? '—',
    incurredAtLabel: e.incurredAt.toLocaleDateString('tr-TR')
  }));
}

interface PageProps {
  searchParams: Promise<{ tab?: string }>;
}

export default async function AdminAccountingPage({ searchParams }: PageProps) {
  const access = await enforceAdminPageAccess('/admin/muhasebe');
  // Görüntüleme yetkisi (accounting.view) sayfayı açar; yazma, dışa aktarma ve
  // fatura belgesi uçları sunucuda accounting.manage ister. Salt okunur
  // görünümde eylem bileşenleri hiç gönderilmez.
  const canManage = hasAdminPermission(access, 'accounting.manage');
  const mask = (e: string) => (access.isSuperAdmin ? e : maskEmail(e));
  const params = await searchParams;
  const tab = parseMuhasebeTab(params.tab);

  let loadError: string | null = null;
  let summary: Awaited<ReturnType<typeof getAccountingSummary>> | null = null;
  let invoiceAlerts: Awaited<ReturnType<typeof getAccountingInvoiceAlertCounts>> | null =
    null;
  let invoices: Awaited<ReturnType<typeof getAccountingInvoices>> = [];
  let emails: Awaited<ReturnType<typeof getAccountingEmailDeliveries>> = [];
  let payouts: Awaited<ReturnType<typeof getAccountingPayouts>> = [];
  let payoutReview: Awaited<ReturnType<typeof getPayoutReviewSummary>> | null = null;
  let reconciliations: Awaited<ReturnType<typeof getAccountingReconciliations>> = [];
  let auditLogs: Awaited<ReturnType<typeof getAccountingAuditLogs>> = [];
  let organizers: Awaited<ReturnType<typeof getAccountingOrganizersOverview>> = [];
  let expenses: Awaited<ReturnType<typeof getAccountingExpenses>> = [];
  let vatSummary: Awaited<ReturnType<typeof getAccountingVatSummary>> | null = null;
  let legacyArchivedCount = 0;

  try {
    // Özet + rozetler her zaman; sekme gövdesi yalnızca aktif tab için
    switch (tab) {
      case 'satis': {
        const [summaryResult, alertResult, orgs] = await Promise.all([
          getAccountingSummary(),
          getAccountingInvoiceAlertCounts(),
          getAccountingOrganizersOverview()
        ]);
        summary = summaryResult;
        invoiceAlerts = alertResult;
        organizers = orgs;
        break;
      }
      case 'faturalar': {
        // Arşivleme bir yazmadır: yalnız yönetim yetkisiyle sayfa açılınca çalışır.
        const archive = canManage ? await archiveLegacyGibInvoices() : { archived: 0 };
        const [summaryResult, invs] = await Promise.all([
          getAccountingSummary(),
          getAccountingInvoices(100, { parasutBoardOnly: true })
        ]);
        summary = summaryResult;
        invoices = invs;
        legacyArchivedCount = archive.archived;
        break;
      }
      case 'hakedis': {
        const [summaryResult, alertResult, pays, review] = await Promise.all([
          getAccountingSummary(),
          getAccountingInvoiceAlertCounts(),
          getAccountingPayouts(50, { fullIban: hasAdminPermission(access, 'finance.iban.view') }),
          getPayoutReviewSummary()
        ]);
        summary = summaryResult;
        invoiceAlerts = alertResult;
        payouts = pays;
        payoutReview = review;
        break;
      }
      case 'vergi': {
        const [summaryResult, alertResult, vat] = await Promise.all([
          getAccountingSummary(),
          getAccountingInvoiceAlertCounts(),
          getAccountingVatSummary()
        ]);
        summary = summaryResult;
        invoiceAlerts = alertResult;
        vatSummary = vat;
        break;
      }
      case 'operasyon': {
        const [summaryResult, alertResult, recs, exps] = await Promise.all([
          getAccountingSummary(),
          getAccountingInvoiceAlertCounts(),
          getAccountingReconciliations(),
          getAccountingExpenses()
        ]);
        summary = summaryResult;
        invoiceAlerts = alertResult;
        reconciliations = recs;
        expenses = exps;
        break;
      }
      case 'izleme': {
        const [summaryResult, alertResult, mail, logs] = await Promise.all([
          getAccountingSummary(),
          getAccountingInvoiceAlertCounts(),
          getAccountingEmailDeliveries(),
          getAccountingAuditLogs()
        ]);
        summary = summaryResult;
        invoiceAlerts = alertResult;
        emails = mail;
        auditLogs = logs;
        break;
      }
    }
  } catch (e) {
    loadError =
      e instanceof Error
        ? e.message
        : 'Muhasebe verileri yüklenemedi. Veritabanı migrasyonu uygulanmış olmalı.';
  }

  const gibRows = toGibRows(invoices);
  const payoutRows = toPayoutRows(payouts);
  const expenseRows = toExpenseRows(expenses);

  const pendingFailed =
    tab === 'faturalar'
      ? gibRows.filter(
          (r) =>
            r.lifecycle === 'red' ||
            r.lifecycle === 'taslak' ||
            r.gibStatus === 'failed'
        ).length
      : (invoiceAlerts?.smsPending ?? 0);
  const faturalarBadge =
    tab === 'faturalar'
      ? gibRows.filter((r) => r.lifecycle === 'red' || r.lifecycle === 'taslak')
          .length
      : (invoiceAlerts?.faturalarBadge ?? 0);

  const einvoiceConfig = getEInvoiceConfig();
  const parasutChannel = describeParasutChannel(einvoiceConfig.parasut);

  const badges: Partial<Record<MuhasebeTabKey, number>> = {
    faturalar: faturalarBadge,
    hakedis: summary?.pendingPayoutCount ?? 0,
    izleme: summary?.emailFailed ?? 0,
    operasyon: summary?.mismatchCount ?? 0
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Finans"
        title="Muhasebe"
        description={
          <>
            Satış özeti, faturalar, hakediş, vergi raporları, iç mutabakat ve e-posta izleme
            {summary ? ` — ${summary.company.tradeName}` : ''}.{' '}
            {canManage ? null : <strong className="font-semibold text-foreground">Salt okunur görünüm.</strong>}
          </>
        }
      />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          Fatura kanalı: {parasutChannel.label}
          {parasutChannel.ready ? ' — hazır' : ` — ${parasutChannel.setupHint ?? 'yapılandırma eksik'}`}
        </span>
        {summary && <span>{formatCompanyTaxLine()}</span>}
      </div>

      {loadError && (
        <p role="alert" className="rounded-[var(--radius-card)] border border-[var(--bf-danger)]/30 bg-[var(--bf-danger-soft)] p-4 text-sm text-[var(--danger-text)]">
          {loadError}
        </p>
      )}

      <MuhasebeTabs active={tab} badges={badges}>
        {tab === 'satis' && (
          <div className="space-y-6">
            {summary && (
              <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
                <StatCard
                  label="Ertelenmiş gelir"
                  value={String(summary.deferredRevenueCount)}
                  sub={money(summary.deferredRevenueAmount)}
                />
              </div>
            )}
            <Section
              title="Organizatör finans görünümü"
              description="Organizatöre tıklayıp geçmiş/gelecek etkinlik ve detay finansları açın"
            >
              <OrganizerFinanceTable organizers={organizers} mask={mask} />
            </Section>
          </div>
        )}

        {tab === 'faturalar' && (
          <div className="space-y-6">
            <div
              className={`rounded-[var(--radius-card)] border p-4 text-sm ${
                parasutChannel.ready
                  ? 'border-[var(--bf-success)]/30 bg-[var(--bf-success-soft)] text-[var(--success-text)]'
                  : 'border-[var(--bf-warning)]/40 bg-[var(--bf-warning-soft)] text-[var(--warning-text)]'
              }`}
            >
              <p className="font-medium">Paraşüt e-fatura kanalı</p>
              <p className="mt-1 opacity-90">
                {parasutChannel.ready
                  ? canManage
                    ? 'Ödeme sonrası fatura Paraşüt’te kesilir ve müşteriye e-posta ile gider. Aşağıdan manuel “Paraşüt’e gönder” de kullanabilirsiniz.'
                    : 'Ödeme sonrası fatura Paraşüt’te kesilir ve müşteriye e-posta ile gider.'
                  : parasutChannel.setupHint}
              </p>
              {parasutChannel.companyId ? (
                <p className="mt-2 text-xs opacity-80">
                  Şirket #{parasutChannel.companyId} ·{' '}
                  <a
                    href={`https://uygulama.parasut.com/${parasutChannel.companyId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    Paraşüt’te aç
                  </a>
                </p>
              ) : null}
            </div>

            {summary && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <StatCard
                  label="Kesilen fatura"
                  value={String(summary.invoiceCount)}
                  sub={money(summary.invoiceTotal)}
                />
                <StatCard
                  label="Bekleyen / taslak"
                  value={String(pendingFailed)}
                  sub="Henüz Paraşüt’e gitmemiş veya hata"
                />
                <StatCard
                  label="Kanal"
                  value={parasutChannel.ready ? 'Hazır' : 'Eksik'}
                  sub="Paraşüt API"
                />
              </div>
            )}

            <Section
              title="Faturalar"
              description={
                legacyArchivedCount > 0
                  ? `Eski GİB / başarısız denemeler arşivlendi (${legacyArchivedCount}). Liste yalnızca Paraşüt aktif faturaları gösterir.`
                  : 'Akış: sipariş ödenir → iç fatura oluşur → Paraşüt’te e-belge kesilir → müşteriye mail. Eski GİB denemeleri listede görünmez.'
              }
            >
              {canManage ? (
                <InvoiceGibTable rows={gibRows} providerMode="parasut" />
              ) : (
                <DataTable
                  caption="Faturalar (salt okunur)"
                  headers={['No', 'Tarih', 'Alıcı', 'Etkinlik', 'Tutar', 'Durum']}
                  rows={gibRows.map((r) => [
                    r.invoiceNumber,
                    r.issuedAtLabel,
                    r.buyerName,
                    r.eventTitle,
                    r.amountLabel,
                    r.status
                  ])}
                  empty="Fatura kaydı yok."
                />
              )}
            </Section>
          </div>
        )}

        {tab === 'hakedis' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              {summary ? (
                <div className="grid flex-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard
                    label="Planlı hakediş"
                    value={String(summary.pendingPayoutCount)}
                    sub={`${money(summary.pendingPayoutAmount)} · banka mutabakatı yok`}
                  />
                  {payoutReview && (
                    <>
                      <StatCard
                        label="Ödeme incelemesine uygun"
                        value={String(payoutReview.categories.payable.count)}
                        sub={money(payoutReview.categories.payable.net)}
                      />
                      <StatCard
                        label="İnceleme gerekli"
                        value={String(payoutReview.categories.needs_review.count)}
                        sub={money(payoutReview.categories.needs_review.net)}
                      />
                      <StatCard
                        label="İptal edilmiş işlem"
                        value={String(payoutReview.categories.cancelled_order.count)}
                        sub={money(payoutReview.categories.cancelled_order.net)}
                      />
                      <StatCard
                        label="Tosla kaydı (inceleme)"
                        value={String(payoutReview.reasons.legacy_tosla.count)}
                        sub={money(payoutReview.reasons.legacy_tosla.net)}
                      />
                      <StatCard
                        label="1 TL test şüphesi (inceleme)"
                        value={String(payoutReview.reasons.test_amount.count)}
                        sub={money(payoutReview.reasons.test_amount.net)}
                      />
                      <StatCard
                        label="Doğrulanmış ödeme"
                        value={String(payoutReview.categories.verified_paid.count)}
                        sub={money(payoutReview.categories.verified_paid.net)}
                      />
                    </>
                  )}
                </div>
              ) : (
                <div />
              )}
              {canManage && <AccountingExportButtons types={['hakedis']} />}
            </div>
            <Section
              title="Organizatör hakedişleri"
              description="Sınıflandırma yalnızca bilgi amaçlıdır; hiçbir kayıt otomatik değişmez. Banka mutabakatı yapılmamış hiçbir tutar kesinleşmiş borç veya ödeme talimatı değildir. Tosla ve test şüphesi kartları “İnceleme gerekli” kaydının alt kırılımıdır. Ödendi işaretlemeden önce banka dökümüyle eşleştirin."
            >
              {canManage ? (
                <PayoutActionsTable rows={payoutRows} />
              ) : (
                <DataTable
                  caption="Hakedişler (salt okunur)"
                  headers={['Organizatör', 'Etkinlik', 'Brüt', 'Hizmet bedeli', 'Net', 'Sınıflandırma', 'Durum']}
                  rows={payoutRows.map((r) => [
                    r.organizerName,
                    r.eventTitle,
                    r.grossLabel,
                    r.commissionLabel,
                    r.netLabel,
                    r.reviewLabel,
                    r.status
                  ])}
                  empty="Hakediş kaydı yok."
                />
              )}
            </Section>
          </div>
        )}

        {tab === 'vergi' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-foreground">Vergi & raporlar</h2>
                <p className="text-sm text-muted-foreground">
                  {canManage ? 'KDV ve BA/BS dışa aktarımları' : 'KDV özeti. Dışa aktarma muhasebe yönetim yetkisi ister.'}
                </p>
              </div>
              {canManage && <AccountingExportButtons types={['kdv', 'ba-bs']} />}
            </div>
            {vatSummary && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="Varsayılan KDV"
                  value={`%${vatSummary.defaultVatRate}`}
                  sub="ACCOUNTING_VAT_RATE"
                />
                <StatCard
                  label="Matrah (net)"
                  value={money(vatSummary.subtotalNet)}
                  sub={`${vatSummary.invoiceCount} kesilen fatura`}
                />
                <StatCard
                  label="KDV tutarı"
                  value={money(vatSummary.vatAmount)}
                  sub="Kesilen faturalar"
                />
                <StatCard
                  label="Brüt toplam"
                  value={money(vatSummary.totalGross)}
                  sub="KDV dahil"
                />
              </div>
            )}
          </div>
        )}

        {tab === 'operasyon' && (
          <div className="space-y-6">
            {summary && (
              <div className="grid gap-4 sm:grid-cols-2">
                <StatCard
                  label="İç kayıt eşleşen (sağlayıcı doğrulanmadı)"
                  value={String(summary.reconciledCount)}
                  sub="reconciled"
                />
                <StatCard
                  label="Uyumsuzluk"
                  value={String(summary.mismatchCount)}
                  sub="mismatch"
                />
              </div>
            )}
            <Section
              title="Ödeme kaydı (iç mutabakat)"
              description="Sağlayıcı raporuyla karşılaştırılmadı: Alınan tutar sipariş tutarıdır, PSP kesintisi sabit oranla (iyzico %2,89) TAHMİN edilmiştir. Kesin mali kayıt olarak kullanmayın."
            >
              <DataTable
                caption="İç mutabakat kayıtları"
                headers={['Sipariş', 'Sağlayıcı', 'Beklenen', 'Alınan (iç kayıt)', 'Tahmini net', 'Durum']}
                rows={reconciliations.map((r) => [
                  r.orderId.slice(0, 8),
                  r.provider,
                  money(r.expectedAmount, r.currency),
                  money(r.receivedAmount, r.currency),
                  money(r.netAmount, r.currency),
                  r.status === 'reconciled' ? 'iç kayıt eşleşti' : r.status
                ])}
                empty="Mutabakat kaydı yok."
              />
            </Section>
            <Section
              title="Giderler"
              description="Platform / etkinlik giderleri — P&L hesaplamasına dahil"
            >
              {canManage ? (
                <AccountingExpensesPanel rows={expenseRows} />
              ) : (
                <DataTable
                  caption="Giderler (salt okunur)"
                  headers={['Tarih', 'Kategori', 'Açıklama', 'Etkinlik', 'Tutar', 'KDV']}
                  rows={expenseRows.map((r) => [
                    r.incurredAtLabel,
                    r.category,
                    r.description,
                    r.eventTitle,
                    r.amountLabel,
                    r.vatLabel
                  ])}
                  empty="Gider kaydı yok."
                />
              )}
            </Section>
          </div>
        )}

        {tab === 'izleme' && (
          <div className="space-y-6">
            {summary && (
              <div className="grid gap-4 sm:grid-cols-2 lg:max-w-md">
                <StatCard
                  label="Başarısız e-posta"
                  value={String(summary.emailFailed)}
                  sub="failed"
                />
              </div>
            )}
            <Section title="E-posta teslimatı" description="Fatura ve bilet onay mailleri">
              <DataTable
                caption="E-posta teslimatı"
                headers={['Alıcı', 'Konu', 'Şablon', 'Durum', 'Tarih']}
                rows={emails.map((e) => [
                  mask(e.to),
                  e.subject,
                  e.template,
                  e.status,
                  (e.sentAt ?? e.createdAt).toLocaleString('tr-TR')
                ])}
                empty="E-posta kaydı yok."
              />
            </Section>
            <Section title="Denetim izi" description="Değişmez muhasebe işlem logu">
              <DataTable
                caption="Muhasebe denetim izi"
                headers={['Tarih', 'İşlem', 'Varlık', 'ID']}
                rows={auditLogs.map((a) => [
                  a.createdAt.toLocaleString('tr-TR'),
                  a.action,
                  a.entityType,
                  a.entityId.slice(0, 8)
                ])}
                empty="Audit log boş."
              />
            </Section>
          </div>
        )}
      </MuhasebeTabs>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)]">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight text-foreground tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}

function Section({
  title,
  description,
  children
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <AdminSection title={title} description={description} className="[&>div:last-child]:p-0">
      {children}
    </AdminSection>
  );
}

function OrganizerFinanceTable({
  organizers,
  mask
}: {
  organizers: Awaited<ReturnType<typeof getAccountingOrganizersOverview>>;
  mask: (email: string) => string;
}) {
  if (organizers.length === 0) {
    return <p className="p-6 text-center text-sm text-muted-foreground">Organizatör kaydı bulunamadı.</p>;
  }
  return (
    <AdminTable
      caption="Organizatör finans görünümü"
      breakpoint="none"
      minWidth={1040}
      columns={[
        { label: 'Organizatör' },
        { label: 'Komisyon' },
        { label: 'Etkinlik', align: 'right' },
        { label: 'Ödenen sipariş', align: 'right' },
        { label: 'Satış', align: 'right' },
        { label: 'Hizmet bedeli', align: 'right' },
        { label: 'KDV', align: 'right' },
        { label: 'Tahmini net tahsilat', align: 'right' },
        { label: 'Planlı hakediş', align: 'right' }
      ]}
    >
      {organizers.map((org) => (
        <AdminTr key={org.organizerId}>
          <AdminTd>
            <Link href={adminHref(`/muhasebe/${org.organizerId}`)} className="font-semibold text-foreground hover:underline">
              {org.organizerName}
            </Link>
            <p className="text-xs text-muted-foreground">{mask(org.ownerEmail)}</p>
          </AdminTd>
          <AdminTd nowrap>
            <span className="font-medium">%{org.commissionRatePercent}</span>
            <p className="text-xs text-muted-foreground">{org.commissionRateCustom ? 'Özel' : 'Varsayılan'}</p>
          </AdminTd>
          <AdminTd align="right">{org.eventCount}</AdminTd>
          <AdminTd align="right">{org.paidOrderCount}</AdminTd>
          <AdminTd align="right" nowrap>{money(org.grossSales)}</AdminTd>
          <AdminTd align="right" nowrap>{money(org.serviceFee)}</AdminTd>
          <AdminTd align="right" nowrap>
            {money(org.vatAmount)}
            <span className="ml-1 text-xs text-muted-foreground">(%{org.vatRate})</span>
          </AdminTd>
          <AdminTd align="right" nowrap>
            <span title="PSP kesintisi sabit oranla tahmin edilmiştir; sağlayıcı verisiyle doğrulanmadı">{money(org.paymentReceived)}</span>
          </AdminTd>
          <AdminTd align="right" nowrap>{money(org.payoutPending)}</AdminTd>
        </AdminTr>
      ))}
    </AdminTable>
  );
}

/** Ham durum kodu → Türkçe etiket ve ton. Bilinmeyen kod olduğu gibi, nötr gösterilir. */
const STATUS_VIEW: Record<string, { label: string; tone: StatusTone }> = {
  issued: { label: 'Kesildi', tone: 'ok' },
  sent: { label: 'Gönderildi', tone: 'ok' },
  recognized: { label: 'Tanındı', tone: 'ok' },
  paid: { label: 'Ödendi işaretli', tone: 'ok' },
  reconciled: { label: 'İç kayıt eşleşti', tone: 'info' },
  'iç kayıt eşleşti': { label: 'İç kayıt eşleşti', tone: 'info' },
  scheduled: { label: 'Planlı hakediş', tone: 'neutral' },
  pending: { label: 'Bekliyor', tone: 'warn' },
  deferred: { label: 'Ertelendi', tone: 'neutral' },
  draft: { label: 'Taslak', tone: 'neutral' },
  mismatch: { label: 'Uyumsuz', tone: 'error' },
  failed: { label: 'Başarısız', tone: 'error' },
  cancelled: { label: 'İptal edilmiş işlem', tone: 'neutral' }
};

function DataTable({
  caption,
  headers,
  rows,
  empty
}: {
  caption: string;
  headers: string[];
  rows: string[][];
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <AdminTable caption={caption} breakpoint="none" minWidth={640} columns={headers.map((h) => ({ label: h }))}>
      {rows.map((row, i) => (
        <AdminTr key={i}>
          {row.map((cell, j) => {
            const status = j === row.length - 1 ? STATUS_VIEW[cell] : undefined;
            return (
              <AdminTd key={j} nowrap={j === row.length - 1}>
                {status ? <StatusPill tone={status.tone}>{status.label}</StatusPill> : cell}
              </AdminTd>
            );
          })}
        </AdminTr>
      ))}
    </AdminTable>
  );
}
