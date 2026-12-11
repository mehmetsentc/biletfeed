/**
 * Paraşüt TEST ŞİRKETİ salt okunur doğrulama (P2 onayının ilk adımı).
 * Belge oluşturmaz, GİB'e gönderim yapmaz, DB'ye dokunmaz.
 *
 * Kullanım (sırlar yalnız ortamdan okunur, asla yazdırılmaz):
 *   PARASUT_TEST_COMPANY_CONFIRM=<test şirketi id> npx tsx scripts/sandbox/parasut-test-company-check.ts
 *
 * Fail-closed: VERCEL_ENV=production, EINVOICE_ENABLED=true veya
 * PARASUT_TEST_COMPANY_CONFIRM ile PARASUT_COMPANY_ID eşleşmezse çağrı yapılmaz.
 * Çıktı: şirket adı (sahibin "bu test şirketi" diye teyidi için), e-belge
 * kullanıcısı olup olmadığı ve kasa/banka hesaplarının adları + kimlikleri
 * (PARASUT_PAYMENT_ACCOUNT_ID eşleştirmesi için).
 */
import {
  getParasutConfig
} from '../../lib/accounting/einvoice/parasut/config';
import {
  parasutRequest,
  asResourceList,
  attrString
} from '../../lib/accounting/einvoice/parasut/client';

export function parasutPreflight(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  if ((env.VERCEL_ENV ?? '').trim() === 'production') problems.push('VERCEL_ENV=production');
  if ((env.EINVOICE_ENABLED ?? '').trim().toLowerCase() === 'true') problems.push('EINVOICE_ENABLED=true (test sırasında kapalı olmalı)');
  const company = (env.PARASUT_COMPANY_ID ?? '').trim();
  const confirm = (env.PARASUT_TEST_COMPANY_CONFIRM ?? '').trim();
  if (!company) problems.push('PARASUT_COMPANY_ID yok');
  if (!confirm || confirm !== company) problems.push('PARASUT_TEST_COMPANY_CONFIRM, PARASUT_COMPANY_ID ile birebir eşleşmeli (test şirketi teyidi)');
  for (const k of ['PARASUT_CLIENT_ID', 'PARASUT_CLIENT_SECRET', 'PARASUT_USERNAME', 'PARASUT_PASSWORD']) {
    if (!(env[k] ?? '').trim()) problems.push(`${k} yok`);
  }
  return problems;
}

async function main() {
  const problems = parasutPreflight();
  if (problems.length) {
    console.error('REDDEDİLDİ (ağ çağrısı yapılmadı):\n- ' + problems.join('\n- '));
    process.exit(2);
  }
  const config = getParasutConfig();
  console.log('API:', config.apiBaseUrl);

  const me = await parasutRequest(config, `${config.apiBaseUrl.replace(/\/v4$/, '')}/v4/me`, {
    query: { include: 'companies' }
  });
  const companies = (me.included ?? []).filter((r) => r.type === 'companies');
  const target = companies.find((c) => String(c.id) === config.companyId);
  console.log('Şirket:', target ? attrString(target, 'name') ?? '(adsız)' : 'BULUNAMADI — kullanıcı bu şirkete erişemiyor');

  const accounts = asResourceList(await parasutRequest(config, '/accounts', { query: { 'page[size]': 25 } }));
  console.log('Kasa/banka hesapları:');
  for (const a of accounts) {
    console.log(`  ${a.id}  ${attrString(a, 'name') ?? ''}  (${attrString(a, 'account_type') ?? '?'})`);
  }
  const pay = config.paymentAccountId;
  console.log('PARASUT_PAYMENT_ACCOUNT_ID listede mi:', pay ? accounts.some((a) => String(a.id) === pay) : 'tanımsız');

  const inbox = asResourceList(await parasutRequest(config, '/e_invoice_inboxes', { query: { 'page[size]': 1 } }).catch(() => ({ data: [] } as never)));
  console.log('e-Fatura gelen kutusu kaydı:', inbox.length > 0 ? 'var' : 'yok/erişilemedi');
  console.log('Hiçbir belge oluşturulmadı.');
}

if (process.argv[1]?.endsWith('parasut-test-company-check.ts')) {
  main().catch((e) => {
    console.error('HATA:', e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
