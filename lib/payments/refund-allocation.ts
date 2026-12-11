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

/**
 * R6 — Tahsilat kırılımlarından (payment_captures.items) YALNIZCA bu siparişin
 * kendi satırlarına ait olanları seçer. Çok etkinlikli sepette aynı ödeme
 * birden fazla siparişi kapsar: başka siparişin / organizatörün kırılımından
 * iade yapılmamalı. Kırılım ↔ sipariş eşlemesi kanıtlanamazsa { ok: false }
 * (iade başlatılmaz → manuel inceleme).
 *
 * Kırılım `itemId` = sepet kalemi id'si = bilet türü id'si (checkout'ta
 * basket item id olarak ticketTypeId gönderilir).
 */
export type CaptureItemRef = { paymentTransactionId: string; itemId?: string; paidPriceMinor: number };

export function resolveOrderCaptureItems(params: {
  captureItems: CaptureItemRef[];
  /** Bu siparişin satırlarındaki bilet türleri */
  orderTicketTypeIds: string[];
  /** Aynı ödemeyi paylaşan DİĞER siparişlerin bilet türleri (sepet grubu) */
  otherOrderTicketTypeIds: string[];
  /** İade edilen biletlerin türleri (önce bu kırılımlar kullanılır) */
  selectedTicketTypeIds: string[];
}):
  | { ok: true; items: CaptureItemRef[] }
  | { ok: false; reason: string } {
  const own = new Set(params.orderTicketTypeIds);
  const others = new Set(params.otherOrderTicketTypeIds);
  const shared = others.size > 0;
  const items = params.captureItems;

  if (items.length === 0) {
    // Kırılım bilgisi yok (eski kayıt). Tek siparişlik ödemede sağlayıcı tek
    // kırılımı kendisi bulur; paylaşılan ödemede eşleme kanıtlanamaz.
    return shared
      ? { ok: false, reason: 'Paylaşılan (sepet) ödemede kırılım bilgisi yok' }
      : { ok: true, items: [] };
  }
  for (const t of own) {
    if (others.has(t)) return { ok: false, reason: 'Aynı bilet türü sepetteki başka siparişte de var' };
  }
  if (items.some((i) => !i.itemId)) {
    if (!shared && items.length === 1) return { ok: true, items: [...items] };
    return { ok: false, reason: 'Ödeme kırılımlarında kalem kimliği yok' };
  }
  if (items.some((i) => !own.has(i.itemId!) && !others.has(i.itemId!))) {
    return { ok: false, reason: 'Ödeme kırılımı hiçbir sipariş satırıyla eşleşmiyor' };
  }
  const mine = items.filter((i) => own.has(i.itemId!));
  if (mine.length === 0) return { ok: false, reason: 'Bu siparişe ait ödeme kırılımı bulunamadı' };
  const selected = new Set(params.selectedTicketTypeIds);
  // Stabil sıralama: iade edilen biletlerin türleri önce
  return {
    ok: true,
    items: [...mine.filter((i) => selected.has(i.itemId!)), ...mine.filter((i) => !selected.has(i.itemId!))]
  };
}
