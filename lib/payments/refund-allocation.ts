/**
 * R5 — Bilet başına gerçekten ödenen tutar (kuruş), saf fonksiyon.
 *
 * Sipariş satırlarının birim fiyatı (order_items.unit_price) BOGO ve yüzde
 * satış indirimini zaten içerir (BOGO'da satır tutarı / adet ortalaması).
 * Kupon / sabit indirim (orders.discount = subtotal − total) satırlarda yoktur;
 * bilet ağırlıklarıyla orantılı dağıtılır. Dağıtım "en büyük kalan" (largest
 * remainder) yöntemiyle kuruş cinsinden yapılır: payların toplamı tahsil edilen
 * sipariş toplamına TAM eşittir, yuvarlama kaybı/fazlası olmaz.
 *
 * Güvenilir kırılım kanıtlanamazsa (satır yok, adet ≠ bilet sayısı, aynı bilet
 * türü farklı fiyatla, satır toplamı ≠ ara toplam, ara toplam − indirim ≠
 * toplam…) TAHMİN YAPILMAZ: { ok: false } → çağıran manuel incelemeye düşer.
 */

export type ShareLine = { ticketTypeId: string; quantity: number; unitPriceMinor: number };
export type ShareTicket = { id: string; ticketTypeId: string };

export type TicketSharesResult =
  | { ok: true; shares: Map<string, number> }
  | { ok: false; reason: string };

/**
 * `totalMinor`'ı ağırlıklara göre en büyük kalan yöntemiyle böler.
 * Eşit kalanlarda önceki indeks önceliklidir (deterministik).
 */
export function largestRemainder(totalMinor: number, weights: number[]): number[] {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new Error('Geçersiz toplam');
  const W = weights.reduce((s, w) => s + w, 0);
  if (weights.length === 0) return [];
  if (W <= 0) throw new Error('Ağırlık toplamı sıfır');
  const T = BigInt(totalMinor);
  const WB = BigInt(W);
  const base: number[] = [];
  const rems: Array<{ i: number; r: bigint }> = [];
  let assigned = 0;
  weights.forEach((w, i) => {
    const num = T * BigInt(w);
    const q = Number(num / WB);
    base.push(q);
    assigned += q;
    rems.push({ i, r: num % WB });
  });
  let left = totalMinor - assigned;
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of rems) {
    if (left <= 0) break;
    base[i] += 1;
    left -= 1;
  }
  return base;
}

export function allocateTicketShares(params: {
  /** Bu siparişin tahsil edilen toplamı (orders.total), kuruş */
  totalMinor: number;
  /** orders.subtotal, kuruş */
  subtotalMinor: number;
  /** orders.discount (kupon / sabit indirim), kuruş */
  discountMinor: number;
  lines: ShareLine[];
  /** Siparişte üretilmiş TÜM biletler (iade/iptal edilmiş dahil), deterministik sırada */
  tickets: ShareTicket[];
}): TicketSharesResult {
  const fail = (reason: string): TicketSharesResult => ({ ok: false, reason });
  const { totalMinor, subtotalMinor, discountMinor, lines, tickets } = params;
  if (![totalMinor, subtotalMinor, discountMinor].every((v) => Number.isSafeInteger(v) && v >= 0)) {
    return fail('Sipariş tutarları geçersiz');
  }
  if (lines.length === 0) return fail('Sipariş satırı (bilet kırılımı) yok');
  if (tickets.length === 0) return fail('Siparişte bilet yok');

  // Bilet türü → birim fiyat ve adet; aynı tür farklı fiyatla gelirse belirsiz
  const byType = new Map<string, { unit: number; qty: number }>();
  let qtySum = 0;
  let linesSum = 0;
  for (const l of lines) {
    if (!Number.isSafeInteger(l.quantity) || l.quantity <= 0) return fail('Satır adedi geçersiz');
    if (!Number.isSafeInteger(l.unitPriceMinor) || l.unitPriceMinor < 0) return fail('Satır birim fiyatı geçersiz');
    const cur = byType.get(l.ticketTypeId);
    if (cur && cur.unit !== l.unitPriceMinor) {
      return fail('Aynı bilet türü farklı birim fiyatlarla satılmış; bilet bazlı tutar belirlenemiyor');
    }
    byType.set(l.ticketTypeId, { unit: l.unitPriceMinor, qty: (cur?.qty ?? 0) + l.quantity });
    qtySum += l.quantity;
    linesSum += l.unitPriceMinor * l.quantity;
  }

  // Her bilet bir satıra karşılık gelmeli; adetler tam eşleşmeli
  const ticketCount = new Map<string, number>();
  for (const t of tickets) {
    if (!byType.has(t.ticketTypeId)) return fail('Bilet türü sipariş satırlarında yok');
    ticketCount.set(t.ticketTypeId, (ticketCount.get(t.ticketTypeId) ?? 0) + 1);
  }
  for (const [type, v] of byType) {
    if ((ticketCount.get(type) ?? 0) !== v.qty) {
      return fail('Sipariş satırı adetleri üretilen bilet sayısıyla eşleşmiyor');
    }
  }

  // Ortalama birim fiyat (BOGO / yüzde indirim) kuruşa yuvarlandığından satır
  // toplamı ara toplamdan bilet başına en çok 1 kuruş sapabilir.
  if (Math.abs(linesSum - subtotalMinor) > qtySum) {
    return fail('Satır toplamı sipariş ara toplamıyla uyuşmuyor');
  }
  // Toplam = ara toplam − indirim (kupon). Uyuşmazsa bilinmeyen bir indirim/ücret var.
  if (Math.abs(subtotalMinor - discountMinor - totalMinor) > 1) {
    return fail('Sipariş toplamı ara toplam − indirim ile uyuşmuyor');
  }
  if (totalMinor > 0 && linesSum <= 0) return fail('Ücretli siparişte satır fiyatları sıfır');

  const weights = tickets.map((t) => byType.get(t.ticketTypeId)!.unit);
  const parts = totalMinor === 0 ? weights.map(() => 0) : largestRemainder(totalMinor, weights);
  const shares = new Map<string, number>();
  tickets.forEach((t, i) => shares.set(t.id, parts[i]!));
  return { ok: true, shares };
}
