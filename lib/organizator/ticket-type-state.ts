/**
 * Bilet türü satış durumu — yalnız gösterim. Satış/kapasite kurallarını
 * değiştirmez; sunucudaki kurallar (satılandan aşağı kapasite düşürmeme,
 * satış geçmişi olan türü silmeme) olduğu gibi geçerlidir.
 */
export type TicketTypeStateInput = {
  status: string;
  sold: number;
  capacity: number;
  saleStartDate: string;
  saleEndDate: string;
};

export type TicketTypeState = {
  key: 'inactive' | 'sold_out' | 'not_started' | 'ended' | 'on_sale';
  label: string;
  tone: 'success' | 'warning' | 'secondary' | 'soldOut' | 'info';
  remaining: number;
  pct: number;
};

export function getTicketTypeState(
  t: TicketTypeStateInput,
  opts: { eventInactive: boolean; soldOutFlag?: boolean; now?: Date }
): TicketTypeState {
  const now = (opts.now ?? new Date()).getTime();
  const remaining = Math.max(0, t.capacity - t.sold);
  const pct = t.capacity > 0 ? Math.min(100, Math.round((t.sold / t.capacity) * 100)) : 0;
  const base = { remaining, pct };
  if (opts.eventInactive || (t.status !== 'active' && t.status !== 'sold_out')) {
    return { ...base, key: 'inactive', label: 'İnaktif', tone: 'secondary' };
  }
  if (opts.soldOutFlag ?? t.status === 'sold_out') {
    return { ...base, key: 'sold_out', label: 'Tükendi', tone: 'soldOut' };
  }
  if (t.capacity > 0 && remaining === 0) {
    return { ...base, key: 'sold_out', label: 'Tükendi', tone: 'soldOut' };
  }
  if (new Date(t.saleStartDate).getTime() > now) {
    return { ...base, key: 'not_started', label: 'Satış başlamadı', tone: 'info' };
  }
  if (new Date(t.saleEndDate).getTime() < now) {
    return { ...base, key: 'ended', label: 'Satış bitti', tone: 'secondary' };
  }
  return { ...base, key: 'on_sale', label: 'Satışta', tone: 'success' };
}
