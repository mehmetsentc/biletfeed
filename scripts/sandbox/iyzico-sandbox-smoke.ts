/**
 * iyzico SANDBOX duman testi (A2 onayı kapsamında). DB'ye dokunmaz.
 *
 *   init     : sandbox checkout formu başlatır, ödeme sayfası adresini yazar
 *   retrieve : <token> için durumu sorgular; imza doğrulamasını ve
 *              mapIyzicoRetrieveToVerify sonucunu raporlar
 *
 * Kullanım (anahtarlar yalnız ortamdan okunur, asla yazdırılmaz):
 *   npx tsx scripts/sandbox/iyzico-sandbox-smoke.ts init
 *   npx tsx scripts/sandbox/iyzico-sandbox-smoke.ts retrieve <token> <orderId>
 *
 * Fail-closed: VERCEL_ENV=production, sandbox dışı IYZICO_BASE_URL veya
 * `sandbox-` öneki taşımayan anahtar varsa hiçbir ağ çağrısı yapılmaz.
 * Ödeme sayfasında yalnız iyzico'nun yayımladığı sandbox test kartları kullanılır.
 */
import { randomUUID } from 'node:crypto';
import { iyzicoPaymentProvider } from '../../lib/payments/providers/iyzico';
import { getIyzicoBaseUrl } from '../../lib/payments/config';
import { isIyzicoSandboxCredential } from '../../lib/runtime/deployment-env';

const SANDBOX_BASE = 'https://sandbox-api.iyzipay.com';

export function sandboxPreflight(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  if ((env.VERCEL_ENV ?? '').trim() === 'production') problems.push('VERCEL_ENV=production');
  const base = (env.IYZICO_BASE_URL ?? '').trim().replace(/\/$/, '');
  if (base !== SANDBOX_BASE) problems.push(`IYZICO_BASE_URL tam olarak ${SANDBOX_BASE} olmalı`);
  if (!isIyzicoSandboxCredential(env.IYZICO_API_KEY)) problems.push('IYZICO_API_KEY sandbox- önekli değil veya yok');
  if (!isIyzicoSandboxCredential(env.IYZICO_SECRET_KEY)) problems.push('IYZICO_SECRET_KEY sandbox- önekli değil veya yok');
  return problems;
}

async function main() {
  const [cmd, token, orderIdArg] = process.argv.slice(2);
  const problems = sandboxPreflight();
  if (problems.length) {
    console.error('REDDEDİLDİ (ağ çağrısı yapılmadı):\n- ' + problems.join('\n- '));
    process.exit(2);
  }
  console.log('Hedef:', getIyzicoBaseUrl(), '(sandbox)');

  if (cmd === 'init') {
    const orderId = randomUUID();
    const appUrl = (process.env.SANDBOX_CALLBACK_BASE ?? 'https://example.invalid').replace(/\/$/, '');
    const res = await iyzicoPaymentProvider.createCheckoutSession({
      orderId,
      amount: 10,
      currency: 'TRY',
      buyer: { id: 'sandbox-buyer', email: 'sandbox-buyer@example.com', name: 'Sandbox Test' },
      items: [{ id: 'sandbox-ga', name: 'Sandbox GA bilet', price: 10, quantity: 1 }],
      eventTitle: 'BiletFeed sandbox duman testi',
      successUrl: `${appUrl}/odeme/basarili`,
      failureUrl: `${appUrl}/odeme/basarisiz`,
      callbackUrl: `${appUrl}/api/payments/callback/iyzico`
    });
    console.log(JSON.stringify({ orderId, token: res.sessionId, paymentPageUrl: res.checkoutUrl }, null, 2));
    console.log('Sonraki adım: sayfada sandbox test kartıyla öde, ardından `retrieve <token> <orderId>`.');
    return;
  }

  if (cmd === 'retrieve' && token && orderIdArg) {
    const r = await iyzicoPaymentProvider.retrieveCheckoutStatus!({ id: orderIdArg, paymentSessionId: token });
    if (!r) throw new Error('Sonuç yok (yapılandırma eksik?)');
    console.log(
      JSON.stringify(
        {
          valid: r.valid,
          status: r.status,
          orderIdMatches: r.orderId === orderIdArg,
          sessionMatches: r.sessionId ? r.sessionId === token : 'yok',
          amount: r.amount,
          currency: r.currency,
          items: r.items?.length ?? 0,
          hasProviderPaymentId: Boolean(r.providerPaymentId)
        },
        null,
        2
      )
    );
    return;
  }

  console.error('Kullanım: init | retrieve <token> <orderId>');
  process.exit(1);
}

if (process.argv[1]?.endsWith('iyzico-sandbox-smoke.ts')) {
  main().catch((e) => {
    console.error('HATA:', e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
