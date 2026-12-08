import { describe, expect, it } from 'vitest';
import { checkDraftAgainstSource } from '@/lib/feed/fact-check';

const source = 'Mor ve Ötesi 14 Mart 2027 tarihinde Ankara CerModern sahnesinde konser verecek. Biletler 900 TL.';

describe('olgu/telif kontrolü', () => {
  it('kaynaktaki olgularla yazılmış taslak temiz', () => {
    const r = checkDraftAgainstSource(
      { title: 'Mor ve Ötesi Ankara’ya geliyor', summary: '14 Mart 2027’de CerModern’de.', content: 'Grup 14 Mart 2027 akşamı Ankara’da sahnede olacak; biletler 900 TL.' },
      source
    );
    expect(r.ok).toBe(true);
  });

  it('kaynakta olmayan tarih/fiyat uydurmasını yakalar', () => {
    const r = checkDraftAgainstSource({ title: 'Mor ve Ötesi', content: 'Kapılar 19:30’da açılacak, VIP 2500 TL.' }, source);
    expect(r.ok).toBe(false);
    expect(r.issues[0].code).toBe('unsupported_number');
  });

  it('uydurma alıntıyı yakalar', () => {
    const r = checkDraftAgainstSource({ title: 'Mor ve Ötesi', content: 'Solist “Ankara bizim için her zaman çok özel bir şehir” dedi.' }, source);
    expect(r.issues.map((i) => i.code)).toContain('unsupported_quote');
  });

  it('kaynaktan birebir uzun kopyayı yakalar', () => {
    const long = 'bir iki üç dört beş altı yedi sekiz dokuz on on bir on iki on üç kelime';
    const r = checkDraftAgainstSource({ title: 'x', content: `Giriş. ${long} son.` }, long);
    expect(r.issues.map((i) => i.code)).toContain('verbatim_copy');
  });

  it('söylenti dilini işaretler', () => {
    const r = checkDraftAgainstSource({ title: 'x', content: 'Kulis bilgisine göre grup dağılıyor.' }, 'grup');
    expect(r.issues.map((i) => i.code)).toContain('rumor_language');
  });

  it('GÖREV 07.1: kaynakta olmayan ay, fiyat, şehir ve satış durumu işaretlenir', () => {
    const src = 'Grup yeni albüm turnesini İzmir konseriyle başlatacağını duyurdu.';
    const res = checkDraftAgainstSource(
      { title: 'Grup turneye çıkıyor', content: 'Konser Mart ayında Ankara\'da, biletler 750 TL ve şimdiden tükendi.' },
      src
    );
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain('unsupported_date');
    expect(codes).toContain('unsupported_price');
    expect(codes).toContain('unsupported_city');
    expect(codes).toContain('unsupported_status');
  });

  it('GÖREV 07.1: kaynakta bulunan şehir/ay uyarı üretmez', () => {
    const src = 'Grup 12 Mart akşamı İzmir Arena sahnesinde olacak.';
    const res = checkDraftAgainstSource({ title: 'Grup İzmir\'de', content: 'Grup 12 Mart akşamı İzmir\'de sahneye çıkıyor.' }, src);
    expect(res.issues.map((i) => i.code)).toEqual([]);
  });
});
