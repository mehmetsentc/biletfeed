/**
 * Ödeme bekleyen siparişlerin stok rezervasyonu (bilet türü sayacı).
 *
 * Değişmez: ticket_types.sold + ticket_types.held <= capacity, held >= 0
 * (DB CHECK). Sayaç birimi bilet türü birimidir (order_items.quantity — masa /
 * loca paketinde paket adedi, kombine/seans biletinde tek tür); issueTickets'in
 * `sold` artışıyla aynı birim olduğu için tüm bilet türlerinde aynı kural geçerli.
 * Koltuklu kalemler ayrıca SeatHold ile koltuk bazında kilitlenir (değişmedi).
 *
 * Yaşam döngüsü (ticket_holds.status, geçişler koşullu ve tek yönlü):
 *   held ──(ödeme tamamlandı, bilet üretildi)──▶ confirmed   sold += q, held -= q
 *   held ──(ödeme başarısız / süre doldu / iptal / refund_required)──▶ released  held -= q
 * Koşullu `UPDATE … WHERE status = 'held'` satır kilidiyle sıralandığından onay
 * ve bırakma tam bir kez olur (eşzamanlı ikinci çağrı 0 satır günceller).
 *
 * Süresi dolup bırakılmış rezervasyona geç gelen başarılı ödeme: issueTickets
 * rezervasyonsuz yoldan `sold + held + q <= capacity` koşuluyla yeniden ayırmayı
 * dener; yer yoksa insufficient_stock → tahsilat refund_required (kayıtlı kalır).
 * PSP durumu belirsiz sipariş beklemede kaldıkça rezervasyon korunur.
 *
 * Ham SQL'de updated_at yazılmaz: TIMESTAMP(3) kolonuna DB oturum saat dilimiyle
 * yazılan NOW() Prisma'nın UTC kuralını bozar (saat dilimi testleri).
 */
import type { Prisma } from '@prisma/client';
import { FulfillmentError } from '@/lib/payments/fulfillment-errors';

type Tx = Prisma.TransactionClient;

export type StockHoldItem = {
  /** order_items.id */
  id: string;
  ticketTypeId: string;
  quantity: number;
  /** Hata mesajı için bilet türü adı */
  name?: string;
};

/**
 * Sipariş kalemleri için atomik rezervasyon. Yer yoksa Error fırlatır (işlem
 * geri alınır; sipariş/rezervasyon oluşmaz). Kalemler bilet türü kimliğine göre
 * sıralanır (eşzamanlı çok kalemli siparişlerde kilit sırası sabit).
 */
export async function reserveStockForOrderItemsInTx(
  tx: Tx,
  params: { orderId: string; items: StockHoldItem[] }
): Promise<void> {
  const items = [...params.items].sort((a, b) => a.ticketTypeId.localeCompare(b.ticketTypeId));
  for (const item of items) {
    const q = Math.max(1, item.quantity);
    const updated = await tx.$executeRaw`
      UPDATE ticket_types
      SET held = held + ${q}
      WHERE id = ${item.ticketTypeId}::uuid
        AND deleted_at IS NULL
        AND sold + held + ${q} <= capacity
    `;
    if (updated !== 1) {
      throw new Error(`"${item.name ?? 'Bilet'}" için yeterli bilet kalmadı`);
    }
    await tx.ticketHold.create({
      data: {
        orderId: params.orderId,
        orderItemId: item.id,
        ticketTypeId: item.ticketTypeId,
        quantity: q
      }
    });
  }
}

/**
 * Kalemin rezervasyonu varsa tam bir kez satışa çevirir (sold += q, held -= q).
 * true → stok bu rezervasyondan karşılandı; false → aktif rezervasyon yok
 * (çağıran rezervasyonsuz koşullu artışı dener).
 */
export async function confirmStockHoldInTx(
  tx: Tx,
  params: { orderItemId: string; units: number }
): Promise<boolean> {
  const hold = await tx.ticketHold.findUnique({ where: { orderItemId: params.orderItemId } });
  if (!hold || hold.status !== 'held') return false;
  const claimed = await tx.ticketHold.updateMany({
    where: { id: hold.id, status: 'held' },
    data: { status: 'confirmed', confirmedAt: new Date() }
  });
  if (claimed.count !== 1) return false;
  if (hold.quantity !== params.units) {
    throw new Error('Stok rezervasyonu sipariş kalemiyle uyuşmuyor');
  }
  const moved = await tx.$executeRaw`
    UPDATE ticket_types
    SET sold = sold + ${hold.quantity}, held = held - ${hold.quantity}
    WHERE id = ${hold.ticketTypeId}::uuid
      AND held >= ${hold.quantity}
  `;
  if (moved !== 1) {
    throw new Error('Stok rezervasyon sayacı tutarsız');
  }
  return true;
}

/**
 * Rezervasyonsuz satış (ücretsiz sipariş, süresi dolmuş rezervasyona geç ödeme,
 * rezervasyon öncesi oluşmuş bekleyen sipariş): yalnızca serbest kapasiteden.
 */
export async function takeFreeStockInTx(
  tx: Tx,
  params: { ticketTypeId: string; units: number }
): Promise<void> {
  const updated = await tx.$executeRaw`
    UPDATE ticket_types
    SET sold = sold + ${params.units}
    WHERE id = ${params.ticketTypeId}::uuid
      AND sold + held + ${params.units} <= capacity
  `;
  if (updated !== 1) {
    throw new FulfillmentError('insufficient_stock', 'Yeterli bilet kalmadı');
  }
}

/**
 * Siparişlerin aktif rezervasyonlarını tam bir kez bırakır. Bırakılan adet döner.
 */
export async function releaseStockHoldsForOrdersInTx(
  tx: Tx,
  orderIds: string[],
  reason: string
): Promise<number> {
  if (orderIds.length === 0) return 0;
  const holds = await tx.ticketHold.findMany({
    where: { orderId: { in: orderIds }, status: 'held' },
    orderBy: { ticketTypeId: 'asc' }
  });
  let released = 0;
  for (const hold of holds) {
    const claimed = await tx.ticketHold.updateMany({
      where: { id: hold.id, status: 'held' },
      data: { status: 'released', releasedAt: new Date(), releaseReason: reason.slice(0, 100) }
    });
    if (claimed.count !== 1) continue;
    const updated = await tx.$executeRaw`
      UPDATE ticket_types
      SET held = held - ${hold.quantity}
      WHERE id = ${hold.ticketTypeId}::uuid
        AND held >= ${hold.quantity}
    `;
    if (updated !== 1) {
      throw new Error('Stok rezervasyon sayacı tutarsız');
    }
    released += hold.quantity;
  }
  return released;
}
