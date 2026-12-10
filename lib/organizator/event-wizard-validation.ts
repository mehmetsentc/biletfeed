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
  // Sunucu: title min 3
  if (input.title.trim().length < 3) {
    return { field: 'title', message: 'Etkinlik başlığı en az 3 karakter olmalı.' };
  }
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

/** 2. adım — Mekan & Konum. Sunucu: online değilse mekan adı gerekir; online URL geçerli olmalı. */
export type VenueStepError = { field: 'venueName' | 'onlineUrl'; message: string };

export function validateVenueStep(input: {
  location: string;
  venueName: string;
  onlineUrl: string;
}): VenueStepError | null {
  if (input.location !== 'online' && !input.venueName.trim()) {
    return { field: 'venueName', message: 'Etkinlik mekanını seçin veya girin.' };
  }
  const url = input.onlineUrl.trim();
  if ((input.location === 'online' || input.location === 'hybrid') && url) {
    let ok = false;
    try {
      const u = new URL(url);
      ok = (u.protocol === 'https:' || u.protocol === 'http:') && url.length <= 500;
    } catch {
      ok = false;
    }
    if (!ok) return { field: 'onlineUrl', message: 'Online katılım bağlantısı geçerli bir https:// adresi olmalı.' };
  }
  return null;
}

/** HTML/biçimlendirme olmadan görünen metin uzunluğu. */
export function plainTextLength(html: string): number {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim().length;
}

/** 3. adım — İçerik. Sunucu: description min 10. */
export function validateContentStep(input: { description: string }): string | null {
  const len = plainTextLength(input.description);
  if (len === 0) return 'Etkinlik açıklamasını yazın.';
  if (len < 10) return 'Açıklama en az 10 karakter olmalı.';
  return null;
}

/** Kaydetme hatasını kullanıcıya anlaşılır biçimde söyler; başarı izlenimi vermez. */
export function describeSaveFailure(err: unknown, online: boolean): string {
  if (!online) {
    return 'İnternet bağlantısı yok. Etkinlik kaydedilmedi; bağlantı gelince tekrar deneyin. Girdiğiniz bilgiler bu cihazda taslak olarak duruyor.';
  }
  if (err instanceof TypeError) {
    return 'Sunucuya ulaşılamadı. Etkinlik kaydedilmedi; lütfen tekrar deneyin.';
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  return 'Etkinlik kaydedilemedi. Lütfen tekrar deneyin.';
}

/**
 * Yanıtı kaybolan (ağ kesintisi) bir oluşturma isteğinden sonra, aynı
 * etkinliğin sunucuda zaten oluşup oluşmadığını bulur. Eşleşme: aynı başlık,
 * aynı başlangıç anı ve isteğin gönderildiği andan sonra oluşturulmuş olmak.
 */
export function findRecentlyCreatedEvent(
  events: Array<{ id: string; title?: string | null; startDate?: string | null; createdAt?: string | null }>,
  target: { title: string; startDate: string; sentAt: number },
  toleranceMs = 120_000
): string | null {
  const wantTitle = target.title.trim().toLocaleLowerCase('tr-TR');
  const wantStart = Date.parse(target.startDate);
  if (!wantTitle || Number.isNaN(wantStart)) return null;
  const match = events.find((ev) => {
    if ((ev.title ?? '').trim().toLocaleLowerCase('tr-TR') !== wantTitle) return false;
    if (Date.parse(ev.startDate ?? '') !== wantStart) return false;
    const created = Date.parse(ev.createdAt ?? '');
    return !Number.isNaN(created) && created >= target.sentAt - toleranceMs;
  });
  return match?.id ?? null;
}
