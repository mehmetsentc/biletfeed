// FAZ 4 A/B izolasyon testleri — yalnız http://localhost:3401. Token değerleri yazdırılmaz.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const F = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const BASE = 'http://localhost:3401';
const PSQL = ['/opt/homebrew/opt/postgresql@16/bin/psql', ['-h', 'localhost', '-p', '55432', '-U', 'postgres', '-d', 'biletfeed_faz4ab', '-tAc']];
const sql = (q) => execFileSync(PSQL[0], [...PSQL[1], q]).toString().trim();
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
async function req(path, { who, method = 'GET', body } = {}) {
  const headers = { origin: BASE };
  if (who) headers.cookie = `session=${who === 'A' ? F.cookieA : F.cookieB}`;
  if (body) headers['content-type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
  const text = r.headers.get('content-type')?.includes('pdf') || r.headers.get('content-type')?.includes('image') ? '' : await r.text();
  return { status: r.status, loc: r.headers.get('location') || '', cc: r.headers.get('cache-control') || '', robots: r.headers.get('x-robots-tag') || '', text };
}
const leaksToken = (t, toks) => toks.some((x) => t.includes(x));
const isLoginRedirect = (r) => (r.status === 307 || r.status === 308 || r.status === 302) && r.loc.includes('/giris');

// 1) Anonim
for (const p of ['/profil', '/biletlerim', `/biletlerim/${F.A.t1}`, '/siparislerim', '/favorilerim', '/takip-ettiklerim', '/bildirimler', '/profil/destek']) {
  const r = await req(p); check(`anonim ${p} → giriş yönlendirmesi`, isLoginRedirect(r), `${r.status}`);
}
for (const p of ['/api/notifications', `/api/tickets/${F.A.t1}/image`, `/api/tickets/${F.A.t1}/pdf`, '/api/favorites', '/api/follows']) {
  const r = await req(p); check(`anonim API ${p} → 401/403`, [401, 403].includes(r.status), `${r.status}`);
}
// 2) Bilet sahipliği
let r = await req(`/biletlerim/${F.A.t1}`, { who: 'A' });
check('A kendi bilet detayını görür', r.status === 200 && r.text.includes('Yaklaşan Konser'), `${r.status}`);
check('A bilet detayı noindex', /noindex/.test(r.text) || /noindex/.test(r.robots));
check('A bilet detayı paylaşımlı önbelleğe kapalı', !/public|s-maxage/.test(r.cc), r.cc);
r = await req(`/biletlerim/${F.B.t1}`, { who: 'A' });
check('A, B biletini URL ile göremez', r.status === 404 && !r.text.includes('B Kullanıcısının'), `${r.status}`);
r = await req(`/api/tickets/${F.B.t1}/image`, { who: 'A' }); check('A, B bilet görselini indiremez', [403, 404].includes(r.status), `${r.status}`);
r = await req(`/api/tickets/${F.B.t1}/pdf`, { who: 'A' }); check('A, B bilet PDF’ini indiremez', [403, 404].includes(r.status), `${r.status}`);
r = await req(`/api/tickets/${F.A.t1}/image`, { who: 'A' }); check('A kendi bilet görselini indirir (private/no-store)', r.status === 200 && /private|no-store/.test(r.cc) && !/public/.test(r.cc), `${r.status} ${r.cc}`);
r = await req(`/api/tickets/${F.A.t1}/pdf`, { who: 'A' }); check('A kendi bilet PDF’ini indirir', r.status === 200, `${r.status} ${r.cc}`);
// 3) QR / token sızıntısı
r = await req('/biletlerim', { who: 'A' });
check('Biletlerim listesi 200', r.status === 200);
check('Liste HTML’inde hiçbir validationToken yok', !leaksToken(r.text, F.A.tokens));
check('Liste B’nin etkinliğini içermez', !r.text.includes('B Kullanıcısının'));
r = await req(`/biletlerim/${F.A.refunded}`, { who: 'A' });
check('İade edilmiş bilet detayında token yok ve giriş QR’ı yok', r.status === 200 && !leaksToken(r.text, F.A.tokens) && r.text.includes('girişte kullanılamaz'), `${r.status}`);
r = await req(`/biletlerim/${F.A.used}`, { who: 'A' });
check('Kullanılmış bilet detayında token yok ve giriş QR’ı yok', r.status === 200 && !leaksToken(r.text, F.A.tokens) && r.text.includes('girişte kullanılamaz'), `${r.status}`);
for (const [k, id] of [['iade', F.A.refunded], ['kullanılmış', F.A.used]]) {
  r = await req(`/api/tickets/${id}/pdf`, { who: 'A' }); check(`${k} bilet PDF giriş belgesi üretmez`, r.status === 409, `${r.status}`);
  r = await req(`/api/tickets/${id}/image`, { who: 'A' }); check(`${k} bilet görseli giriş belgesi üretmez`, r.status === 409, `${r.status}`);
}
// 4) Siparişler
r = await req('/siparislerim', { who: 'A' });
const short = (id) => id.slice(0, 8).toUpperCase();
check('A siparişlerinde kendi siparişi var', r.text.includes(short(F.A.orderPaid)));
check('A siparişlerinde B siparişi yok', !r.text.includes(short(F.B.orderPaid)));
check('Süresi dolmuş sipariş satış gibi görünmez', r.text.includes('Süresi doldu'));
check('Siparişler sayfası noindex', /noindex/.test(r.text));
// 5) Bildirimler
r = await req('/bildirimler', { who: 'A' });
check('A bildirimlerinde B bildirimi yok', !r.text.includes('B GIZLI'));
await req('/api/notifications', { who: 'A', method: 'PATCH', body: { id: F.B.notif } });
check('A, B bildirimini okundu yapamaz', sql(`select read from notifications where id='${F.B.notif}'`) === 'f');
r = await req('/api/notifications', { who: 'B' });
check('B API bildirimleri A’nınkini içermez', r.status === 200 && !r.text.includes('A bildirimi'));
// 6) Favori / takip / profil
r = await req('/favorilerim', { who: 'B' });
check('B favorilerinde A favorisi yok', !r.text.includes('Yaklaşan Konser') && r.text.includes('B Kullanıcısının'));
r = await req('/takip-ettiklerim', { who: 'A' }); check('A takip ettiklerinde organizatör görünür', r.text.includes('Sentetik Sahne'));
r = await req('/takip-ettiklerim', { who: 'B' }); check('B takip listesi boş (A’nınki sızmaz)', !r.text.includes('Sentetik Sahne'));
r = await req('/profil', { who: 'A' }); const pA = r;
check('A profil merkezi A adını gösterir', r.text.includes('Ayşe Sentetik') && !r.text.includes('Berk Sentetik'));
check('Profil merkezi paylaşımlı önbelleğe kapalı', !/public|s-maxage/.test(r.cc), r.cc);
r = await req('/profil', { who: 'B' });
check('Hesap değiştirme: aynı istemcide B, A verisini görmez', r.text.includes('Berk Sentetik') && !r.text.includes('Ayşe Sentetik'));
check('Profil merkezi QR token içermez', !leaksToken(pA.text, F.A.tokens));
// 7) Destek
r = await req('/api/support', { who: 'A', method: 'POST', body: { category: 'other', body: 'Sentetik destek talebi FAZ4' } });
check('Destek talebi A adına kaydedilir', r.status === 200 && sql(`select count(*) from user_support_tickets t join users u on u.id=t.user_id where u.firebase_uid='faz4-a'`) !== '0', `${r.status}`);
// 7b) Token'sız yazdırma
r = await req(`/biletlerim/${F.A.t1}/yazdir`, { who: 'A' });
{ const i = r.text.indexOf('token='); check('A kendi biletini token\'sız yazdırma sayfasında açar', r.status === 200 && i < 0, `${r.status}${i >= 0 ? ' bağlam: ' + JSON.stringify(r.text.slice(Math.max(0, i - 90), i + 6)) : ''}`); }
r = await req(`/biletlerim/${F.B.t1}/yazdir`, { who: 'A' }); check('A, B biletinin yazdırma sayfasını açamaz', r.status === 404, `${r.status}`);
r = await req(`/biletlerim/${F.A.t1}/yazdir`); check('anonim yazdırma → giriş yönlendirmesi', [302, 303, 307].includes(r.status) || /giris/.test(r.text), `${r.status}`);
r = await req(`/biletlerim/${F.A.t1}`, { who: 'A' }); check('Bilet detayında token taşıyan yazdırma bağlantısı yok', r.status === 200 && !/print\?token=/.test(r.text), `${r.status}`);
r = await req(`/biletlerim/${F.A.refunded}/yazdir`, { who: 'A' }); check('İade edilmiş bilet yazdırma belgesi üretmez', r.status !== 200 || !/data:image\/png/.test(r.text), `${r.status}`);

// 8) Aktarım
r = await req(`/api/tickets/transfers/${F.transferId}/cancel`, { who: 'B', method: 'POST' });
check('Alıcı (B) aktarımı iptal edemez', r.status === 403 && sql(`select status from ticket_transfers where id='${F.transferId}'`) === 'pending', `${r.status}`);
r = await req(`/api/tickets/transfers/${F.transferId}/accept`, { who: 'A', method: 'POST' });
check('A kendi gönderdiği aktarımı kabul edemez', r.status >= 400 && sql(`select user_id from purchased_tickets where id='${F.A.t2}'`) === F.A.id, `${r.status}`);
r = await req('/biletlerim', { who: 'A' });
check('Kabul öncesi bilet hâlâ A’da ve "Aktarım bekliyor"', r.text.includes('Aktarım') );
r = await req(`/api/tickets/transfers/${F.transferId}/accept`, { who: 'B', method: 'POST' });
check('B aktarımı kabul eder', r.status === 200 && sql(`select user_id from purchased_tickets where id='${F.A.t2}'`) === F.B.id, `${r.status}`);
check('Kabulde bilet token\'ı ve kodu yenilendi', sql(`select validation_token from purchased_tickets where id='${F.A.t2}'`) !== F.A.tokens[1] && Boolean(sql(`select token_nonce from purchased_tickets where id='${F.A.t2}'`)));
r = await req(`/api/tickets/transfers/${F.transferId}/cancel`, { who: 'A', method: 'POST' });
check('Tamamlanmış aktarım gönderen tarafından geri alınamaz', r.status >= 400 && sql(`select status from ticket_transfers where id='${F.transferId}'`) === 'completed', `${r.status}`);
r = await req(`/api/tickets/transfers/${F.transferId}/accept`, { who: 'B', method: 'POST' });
check('Aynı aktarım ikinci kez kabul edilemez', r.status === 409, `${r.status}`);
r = await req(`/biletlerim/${F.A.t2}`, { who: 'A' }); check('Aktarım sonrası A eski bileti göremez', r.status === 404, `${r.status}`);
r = await req(`/api/tickets/${F.A.t2}/pdf`, { who: 'A' }); check('Aktarım sonrası A PDF indiremez', [403, 404].includes(r.status), `${r.status}`);
r = await req(`/biletlerim/${F.A.t2}`, { who: 'B' }); check('B devraldığı bileti görür', r.status === 200, `${r.status}`);
// 9) Oturum iptali
r = await req('/api/auth/revoke-all-sessions', { who: 'A', method: 'POST' });
check('A tüm oturumları kapatır', r.status === 200, `${r.status}`);
r = await req('/profil', { who: 'A' }); check('İptal sonrası A çerezi profil açamaz', isLoginRedirect(r), `${r.status}`);
r = await req('/api/notifications', { who: 'A' }); check('İptal sonrası A çerezi API’de 401', r.status === 401, `${r.status}`);
r = await req(`/api/tickets/${F.A.t1}/pdf`, { who: 'A' }); check('İptal sonrası A PDF indiremez', [401, 403].includes(r.status), `${r.status}`);
r = await req('/profil', { who: 'B' }); check('A’nın iptali B oturumunu etkilemez', r.status === 200, `${r.status}`);

const failed = results.filter((x) => !x.ok).length;
console.log(`\nTOPLAM ${results.length}  PASS ${results.length - failed}  FAIL ${failed}`);
