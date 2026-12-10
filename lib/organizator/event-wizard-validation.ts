/**
 * Etkinlik oluşturma sihirbazı — 1. adım (Temel Bilgiler) istemci doğrulaması.
 * Sunucu doğrulamasının yerini tutmaz; yalnız hatayı alanın bulunduğu adımda,
 * son adımdan önce göstermek içindir.
 */
export type BasicsField = 'title' | 'category' | 'startDate' | 'startTime' | 'endDate';

export type BasicsStepInput = {
  title: string;
  category: string;
  isFestival: boolean;
  /** Tek etkinlikte ilk seans; tekrarlayan modda seans kontrolü ayrıca yapılır. */
  firstSession: { startDate: string; startTime: string; endDate: string } | null;
  recurring: boolean;
};

export type BasicsStepError = { field: BasicsField; message: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

export function validateBasicsStep(input: BasicsStepInput): BasicsStepError | null {
  if (!input.title.trim()) return { field: 'title', message: 'Etkinlik başlığını girin.' };
  if (!input.category) return { field: 'category', message: 'Etkinlik kategorisini seçin.' };
  if (input.recurring) return null;
  const s = input.firstSession;
  if (!s || !DATE_RE.test(s.startDate.trim())) {
    return { field: 'startDate', message: 'Geçerli bir başlangıç tarihi girin.' };
  }
  if (!TIME_RE.test(s.startTime.trim())) {
    return { field: 'startTime', message: 'Başlangıç saatini seçin.' };
  }
  if (input.isFestival && !DATE_RE.test(s.endDate.trim())) {
    return { field: 'endDate', message: 'Festival için bitiş tarihi girin.' };
  }
  if (input.isFestival && s.endDate < s.startDate) {
    return { field: 'endDate', message: 'Bitiş tarihi başlangıçtan önce olamaz.' };
  }
  return null;
}
