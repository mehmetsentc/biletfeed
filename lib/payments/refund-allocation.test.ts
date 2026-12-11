import { describe, expect, it } from 'vitest';
import { allocateTicketShares, largestRemainder, resolveOrderCaptureItems } from './refund-allocation';

const tickets = (spec: Array<[string, number]>) =>
  spec.flatMap(([type, n]) => Array.from({ length: n }, (_, i) => ({ id: `${type}-${i + 1}`, ticketTypeId: type })));

function shares(params: Parameters<typeof allocateTicketShares>[0]) {
  const r = allocateTicketShares(params);
  if (!r.ok) throw new Error(r.reason);
  return Object.fromEntries(r.shares);
}

describe('R5 bilet başına ödenen tutar (largest remainder, kuruş)', () => {
  it('largestRemainder: 100 TL / 3 bilet → 3334 + 3333 + 3333, toplam tam', () => {
    expect(largestRemainder(10000, [1, 1, 1])).toEqual([3334, 3333, 3333]);
    expect(largestRemainder(10000, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(10000);
  });

  it('farklı fiyatlı bilet türleri: her bilet kendi fiyatını alır', () => {
    const s = shares({
      totalMinor: 40000, subtotalMinor: 40000, discountMinor: 0,
      lines: [{ ticketTypeId: 'vip', quantity: 1, unitPriceMinor: 30000 }, { ticketTypeId: 'gen', quantity: 1, unitPriceMinor: 10000 }],
      tickets: tickets([['vip', 1], ['gen', 1]])
    });
    expect(s).toEqual({ 'vip-1': 30000, 'gen-1': 10000 });
  });

  it('yüzde indirim (birim fiyata gömülü, %15 × 99,99): toplam korunur', () => {
    // 99.99 × 0.85 = 84.99 (yuvarlanmış birim), 3 adet
    const s = shares({
      totalMinor: 25497, subtotalMinor: 25497, discountMinor: 0,
      lines: [{ ticketTypeId: 'a', quantity: 3, unitPriceMinor: 8499 }],
      tickets: tickets([['a', 3]])
    });
    expect(Object.values(s)).toEqual([8499, 8499, 8499]);
  });

  it('sabit kupon (50 TL) farklı fiyatlara orantılı dağıtılır, toplam = tahsilat', () => {
    // 300 + 100 = 400, kupon 50 → 350
    const s = shares({
      totalMinor: 35000, subtotalMinor: 40000, discountMinor: 5000,
      lines: [{ ticketTypeId: 'vip', quantity: 1, unitPriceMinor: 30000 }, { ticketTypeId: 'gen', quantity: 1, unitPriceMinor: 10000 }],
      tickets: tickets([['vip', 1], ['gen', 1]])
    });
    expect(s).toEqual({ 'vip-1': 26250, 'gen-1': 8750 });
  });

  it('BOGO (3 bilet, 2 ücretli × 100 TL): ortalama birim 66,67; paylar 200 TL toplamına tam eşit', () => {
    const s = shares({
      totalMinor: 20000, subtotalMinor: 20000, discountMinor: 0,
      lines: [{ ticketTypeId: 'b', quantity: 3, unitPriceMinor: 6667 }],
      tickets: tickets([['b', 3]])
    });
    expect(Object.values(s)).toEqual([6667, 6667, 6666]);
    expect(Object.values(s).reduce((a, b) => a + b, 0)).toBe(20000);
  });

  it('çok adetli + kupon + yuvarlama: 100 TL kuponlu 3 farklı satır, toplam tam', () => {
    const s = shares({
      totalMinor: 33333, subtotalMinor: 43333, discountMinor: 10000,
      lines: [
        { ticketTypeId: 'a', quantity: 2, unitPriceMinor: 12000 },
        { ticketTypeId: 'b', quantity: 3, unitPriceMinor: 6444 }
      ],
      tickets: tickets([['a', 2], ['b', 3]])
    });
    expect(Object.values(s).reduce((a, b) => a + b, 0)).toBe(33333);
    expect(s['a-1']).toBeGreaterThan(s['b-1']);
  });

  it('güvenilir kırılım yoksa tahmin yapılmaz (manual_review)', () => {
    const base = { totalMinor: 20000, subtotalMinor: 20000, discountMinor: 0 };
    // satır yok (eski sipariş)
    expect(allocateTicketShares({ ...base, lines: [], tickets: tickets([['a', 2]]) }).ok).toBe(false);
    // adet ≠ bilet sayısı
    expect(allocateTicketShares({ ...base, lines: [{ ticketTypeId: 'a', quantity: 3, unitPriceMinor: 10000 }], tickets: tickets([['a', 2]]) }).ok).toBe(false);
    // aynı tür farklı fiyat
    expect(
      allocateTicketShares({
        ...base,
        lines: [{ ticketTypeId: 'a', quantity: 1, unitPriceMinor: 5000 }, { ticketTypeId: 'a', quantity: 1, unitPriceMinor: 15000 }],
        tickets: tickets([['a', 2]])
      }).ok
    ).toBe(false);
    // toplam ≠ ara toplam − indirim (kayıt dışı indirim)
    expect(
      allocateTicketShares({ totalMinor: 15000, subtotalMinor: 20000, discountMinor: 0, lines: [{ ticketTypeId: 'a', quantity: 2, unitPriceMinor: 10000 }], tickets: tickets([['a', 2]]) }).ok
    ).toBe(false);
    // satır toplamı ara toplamdan sapıyor
    expect(
      allocateTicketShares({ totalMinor: 30000, subtotalMinor: 30000, discountMinor: 0, lines: [{ ticketTypeId: 'a', quantity: 2, unitPriceMinor: 10000 }], tickets: tickets([['a', 2]]) }).ok
    ).toBe(false);
  });
});

describe('R6 tahsilat kırılımı ↔ sipariş eşlemesi', () => {
  const A = { paymentTransactionId: 'tx-a', itemId: 'ttA', paidPriceMinor: 10000 };
  const B = { paymentTransactionId: 'tx-b', itemId: 'ttB', paidPriceMinor: 5000 };
  const C = { paymentTransactionId: 'tx-c', itemId: 'ttC', paidPriceMinor: 7000 };

  it('sepet: yalnızca bu siparişin kırılımları, seçilen türler önce', () => {
    const r = resolveOrderCaptureItems({
      captureItems: [A, C, B],
      orderTicketTypeIds: ['ttB', 'ttC'],
      otherOrderTicketTypeIds: ['ttA'],
      selectedTicketTypeIds: ['ttB']
    });
    expect(r).toEqual({ ok: true, items: [B, C] });
  });

  it('eşleme kanıtlanamazsa ok=false', () => {
    const base = { orderTicketTypeIds: ['ttB'], otherOrderTicketTypeIds: ['ttA'], selectedTicketTypeIds: ['ttB'] };
    // kırılım bilgisi yok (paylaşılan ödeme)
    expect(resolveOrderCaptureItems({ ...base, captureItems: [] }).ok).toBe(false);
    // kalem kimliği yok
    expect(resolveOrderCaptureItems({ ...base, captureItems: [{ ...A, itemId: undefined }, B] }).ok).toBe(false);
    // bilinmeyen kalem
    expect(resolveOrderCaptureItems({ ...base, captureItems: [A, B, C] }).ok).toBe(false);
    // bu siparişe ait kırılım yok
    expect(resolveOrderCaptureItems({ ...base, captureItems: [A] }).ok).toBe(false);
    // aynı tür iki siparişte
    expect(resolveOrderCaptureItems({ ...base, otherOrderTicketTypeIds: ['ttB'], captureItems: [B] }).ok).toBe(false);
  });

  it('tek siparişlik ödeme: kırılımsız eski kayıt ve kimliksiz tek kırılım kabul', () => {
    const single = { orderTicketTypeIds: ['ttA'], otherOrderTicketTypeIds: [], selectedTicketTypeIds: ['ttA'] };
    expect(resolveOrderCaptureItems({ ...single, captureItems: [] })).toEqual({ ok: true, items: [] });
    const noId = { ...A, itemId: undefined };
    expect(resolveOrderCaptureItems({ ...single, captureItems: [noId] })).toEqual({ ok: true, items: [noId] });
  });
});
