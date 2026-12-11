import { NextRequest, NextResponse } from 'next/server';
import type { PaymentProviderName } from '@/lib/payments/types';
import { getAppBaseUrl, isMockPaymentAllowed } from '@/lib/payments/config';
import { logPaymentAudit } from '@/lib/payments/payment-audit';
import { verifyPaymentCallback } from '@/lib/payments/process';
import { handleVerifiedPayment } from '@/lib/payments/captures';
import { failPendingOrder } from '@/lib/services/orders';

/** Browser POST + 302 — Tosla / İyzico Checkout Form */
const BROWSER_REDIRECT_PROVIDERS: PaymentProviderName[] = ['tosla', 'iyzico'];

function isBrowserRedirectProvider(p: PaymentProviderName) {
  return BROWSER_REDIRECT_PROVIDERS.includes(p);
}

function redirectResponse(provider: PaymentProviderName, orderId: string, success: boolean) {
  const base = getAppBaseUrl();
  const url = success
    ? `${base}/odeme/basarili?order=${orderId}`
    : `${base}/odeme/basarisiz?order=${orderId}`;
  return NextResponse.redirect(url, { status: 302 });
}

/** Para alındı ama bilet oluşturulamadı — kullanıcı tekrar ödemesin */
function receivedNeedsReviewRedirect(orderId: string) {
  const base = getAppBaseUrl();
  return NextResponse.redirect(
    `${base}/odeme/basarisiz?order=${orderId}&durum=inceleme`,
    { status: 302 }
  );
}

function errorRedirect(provider: PaymentProviderName) {
  const base = getAppBaseUrl();
  return NextResponse.redirect(`${base}/odeme/basarisiz`, { status: 302 });
}

const ALLOWED: PaymentProviderName[] = [
  'mock',
  'iyzico',
  'paytr',
  'stripe',
  'tosla',
];

/**
 * Callback doğrulaması uygulanmamış sağlayıcılar (R13). Doğrulayıcıları her
 * çağrıda hata fırlatıp kontrolsüz 500 üretiyordu; bu sağlayıcılarla hiç ödeme
 * başlatılamaz (`assertCheckoutProviderReady`). Kontrollü 410 döner, DB'ye
 * dokunulmaz. Tosla geçmiş siparişler için aktif kalır.
 */
const DISABLED_CALLBACK_PROVIDERS: PaymentProviderName[] = ['paytr', 'stripe'];

function disabledProviderResponse(provider: PaymentProviderName) {
  logPaymentAudit('callback_failed', { provider, reason: 'provider_disabled' });
  return NextResponse.json(
    { error: 'Bu ödeme sağlayıcısı kullanılmıyor' },
    { status: 410 }
  );
}

interface RouteParams {
  params: Promise<{ provider: string }>;
}

/** Tarayıcı / panel URL kontrolü — ödeme callback’i POST ile gelir */
export async function GET(
  _request: NextRequest,
  { params }: RouteParams
) {
  const { provider: raw } = await params;
  const provider = raw.toLowerCase() as PaymentProviderName;
  if (!ALLOWED.includes(provider)) {
    return NextResponse.json({ error: 'Geçersiz sağlayıcı' }, { status: 400 });
  }
  if (DISABLED_CALLBACK_PROVIDERS.includes(provider)) {
    return NextResponse.json({ error: 'Bu ödeme sağlayıcısı kullanılmıyor' }, { status: 410 });
  }
  return NextResponse.json({
    ok: true,
    provider,
    message:
      'Ödeme callback endpoint’i hazır. İyzico / ödeme kuruluşu bu adrese POST atar; tarayıcıda açmak gerekmez.'
  });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const { provider: raw } = await params;
  const provider = raw.toLowerCase() as PaymentProviderName;

  if (!ALLOWED.includes(provider)) {
    return NextResponse.json({ error: 'Geçersiz sağlayıcı' }, { status: 400 });
  }

  if (DISABLED_CALLBACK_PROVIDERS.includes(provider)) {
    return disabledProviderResponse(provider);
  }

  if (provider === 'mock' && !isMockPaymentAllowed()) {
    return NextResponse.json({ error: 'Mock ödeme kapalı' }, { status: 403 });
  }

  logPaymentAudit('callback_received', { provider });

  try {
    const verified = await verifyPaymentCallback(provider, request);

    if (!verified.valid || !verified.orderId) {
      logPaymentAudit('callback_failed', {
        provider,
        reason: 'invalid_verification'
      });
      if (isBrowserRedirectProvider(provider)) return errorRedirect(provider);
      return NextResponse.json({ error: 'Doğrulama başarısız' }, { status: 400 });
    }

    logPaymentAudit('callback_verified', {
      provider,
      orderId: verified.orderId,
      status: verified.status,
      providerPaymentId: verified.providerPaymentId
    });

    if (verified.status === 'paid') {
      // GÖREV 02: tahsilat bilet oluşturmadan önce kalıcı kaydedilir; bilet
      // oluşturulamazsa ödeme refund_required / manual_review kuyruğuna düşer.
      const result = await handleVerifiedPayment({ provider, verified });

      if (result.outcome === 'fulfilled') {
        if (isBrowserRedirectProvider(provider)) return redirectResponse(provider, result.orderId, true);
        return NextResponse.json({
          success: true,
          orderId: result.orderId,
          ticketCount: result.ticketCount,
          alreadyFulfilled: result.alreadyFulfilled
        });
      }

      logPaymentAudit('callback_failed', {
        provider,
        orderId: result.orderId,
        reason: `capture_${result.outcome}:${result.reason}`
      });
      if (isBrowserRedirectProvider(provider)) {
        // retry_later: tahsilat kayıtlı, cron yeniden deneyecek — kullanıcıya
        // yine "ödeme alındı, inceleniyor" gösterilir (tekrar ödeme yapmasın).
        return receivedNeedsReviewRedirect(result.orderId);
      }
      // Sunucu-sunucu bildirimlerinde retry_later için 5xx: PSP yeniden denerse
      // aynı tahsilat satırı üzerinden idempotent işlenir.
      return NextResponse.json(
        { success: false, outcome: result.outcome },
        { status: result.outcome === 'retry_later' ? 503 : 200 }
      );
    }

    await failPendingOrder({
      orderId: verified.orderId,
      provider,
      providerPaymentId: verified.providerPaymentId
    });

    if (isBrowserRedirectProvider(provider)) return redirectResponse(provider, verified.orderId, false);
    return NextResponse.json({ success: false, status: verified.status });
  } catch (err) {
    logPaymentAudit('callback_failed', {
      provider,
      reason: err instanceof Error ? err.message : 'unknown'
    });
    if (isBrowserRedirectProvider(provider)) return errorRedirect(provider);
    return NextResponse.json({ error: 'Callback işlenemedi' }, { status: 500 });
  }
}
