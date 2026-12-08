/**
 * Türkiye'nin 81 ili — keşif motorunun şehir sözlüğü (GÖREV 06).
 *
 * Slug'lar mevcut `cities.slug` değerleriyle uyumludur (ASCII, küçük harf).
 * İstisna: Afyonkarahisar tarihsel olarak `afyon` slug'ıyla kayıtlı; mevcut
 * şehir satırını bölmemek için korunur.
 */
export type TurkeyRegion =
  | 'Marmara'
  | 'Ege'
  | 'Akdeniz'
  | 'İç Anadolu'
  | 'Karadeniz'
  | 'Doğu Anadolu'
  | 'Güneydoğu Anadolu';

export interface Province {
  plate: number;
  slug: string;
  name: string;
  region: TurkeyRegion;
}

export const TURKEY_PROVINCES: readonly Province[] = [
  { plate: 1, slug: 'adana', name: 'Adana', region: 'Akdeniz' },
  { plate: 2, slug: 'adiyaman', name: 'Adıyaman', region: 'Güneydoğu Anadolu' },
  { plate: 3, slug: 'afyon', name: 'Afyonkarahisar', region: 'Ege' },
  { plate: 4, slug: 'agri', name: 'Ağrı', region: 'Doğu Anadolu' },
  { plate: 5, slug: 'amasya', name: 'Amasya', region: 'Karadeniz' },
  { plate: 6, slug: 'ankara', name: 'Ankara', region: 'İç Anadolu' },
  { plate: 7, slug: 'antalya', name: 'Antalya', region: 'Akdeniz' },
  { plate: 8, slug: 'artvin', name: 'Artvin', region: 'Karadeniz' },
  { plate: 9, slug: 'aydin', name: 'Aydın', region: 'Ege' },
  { plate: 10, slug: 'balikesir', name: 'Balıkesir', region: 'Marmara' },
  { plate: 11, slug: 'bilecik', name: 'Bilecik', region: 'Marmara' },
  { plate: 12, slug: 'bingol', name: 'Bingöl', region: 'Doğu Anadolu' },
  { plate: 13, slug: 'bitlis', name: 'Bitlis', region: 'Doğu Anadolu' },
  { plate: 14, slug: 'bolu', name: 'Bolu', region: 'Karadeniz' },
  { plate: 15, slug: 'burdur', name: 'Burdur', region: 'Akdeniz' },
  { plate: 16, slug: 'bursa', name: 'Bursa', region: 'Marmara' },
  { plate: 17, slug: 'canakkale', name: 'Çanakkale', region: 'Marmara' },
  { plate: 18, slug: 'cankiri', name: 'Çankırı', region: 'İç Anadolu' },
  { plate: 19, slug: 'corum', name: 'Çorum', region: 'Karadeniz' },
  { plate: 20, slug: 'denizli', name: 'Denizli', region: 'Ege' },
  { plate: 21, slug: 'diyarbakir', name: 'Diyarbakır', region: 'Güneydoğu Anadolu' },
  { plate: 22, slug: 'edirne', name: 'Edirne', region: 'Marmara' },
  { plate: 23, slug: 'elazig', name: 'Elazığ', region: 'Doğu Anadolu' },
  { plate: 24, slug: 'erzincan', name: 'Erzincan', region: 'Doğu Anadolu' },
  { plate: 25, slug: 'erzurum', name: 'Erzurum', region: 'Doğu Anadolu' },
  { plate: 26, slug: 'eskisehir', name: 'Eskişehir', region: 'İç Anadolu' },
  { plate: 27, slug: 'gaziantep', name: 'Gaziantep', region: 'Güneydoğu Anadolu' },
  { plate: 28, slug: 'giresun', name: 'Giresun', region: 'Karadeniz' },
  { plate: 29, slug: 'gumushane', name: 'Gümüşhane', region: 'Karadeniz' },
  { plate: 30, slug: 'hakkari', name: 'Hakkari', region: 'Doğu Anadolu' },
  { plate: 31, slug: 'hatay', name: 'Hatay', region: 'Akdeniz' },
  { plate: 32, slug: 'isparta', name: 'Isparta', region: 'Akdeniz' },
  { plate: 33, slug: 'mersin', name: 'Mersin', region: 'Akdeniz' },
  { plate: 34, slug: 'istanbul', name: 'İstanbul', region: 'Marmara' },
  { plate: 35, slug: 'izmir', name: 'İzmir', region: 'Ege' },
  { plate: 36, slug: 'kars', name: 'Kars', region: 'Doğu Anadolu' },
  { plate: 37, slug: 'kastamonu', name: 'Kastamonu', region: 'Karadeniz' },
  { plate: 38, slug: 'kayseri', name: 'Kayseri', region: 'İç Anadolu' },
  { plate: 39, slug: 'kirklareli', name: 'Kırklareli', region: 'Marmara' },
  { plate: 40, slug: 'kirsehir', name: 'Kırşehir', region: 'İç Anadolu' },
  { plate: 41, slug: 'kocaeli', name: 'Kocaeli', region: 'Marmara' },
  { plate: 42, slug: 'konya', name: 'Konya', region: 'İç Anadolu' },
  { plate: 43, slug: 'kutahya', name: 'Kütahya', region: 'Ege' },
  { plate: 44, slug: 'malatya', name: 'Malatya', region: 'Doğu Anadolu' },
  { plate: 45, slug: 'manisa', name: 'Manisa', region: 'Ege' },
  { plate: 46, slug: 'kahramanmaras', name: 'Kahramanmaraş', region: 'Akdeniz' },
  { plate: 47, slug: 'mardin', name: 'Mardin', region: 'Güneydoğu Anadolu' },
  { plate: 48, slug: 'mugla', name: 'Muğla', region: 'Ege' },
  { plate: 49, slug: 'mus', name: 'Muş', region: 'Doğu Anadolu' },
  { plate: 50, slug: 'nevsehir', name: 'Nevşehir', region: 'İç Anadolu' },
  { plate: 51, slug: 'nigde', name: 'Niğde', region: 'İç Anadolu' },
  { plate: 52, slug: 'ordu', name: 'Ordu', region: 'Karadeniz' },
  { plate: 53, slug: 'rize', name: 'Rize', region: 'Karadeniz' },
  { plate: 54, slug: 'sakarya', name: 'Sakarya', region: 'Marmara' },
  { plate: 55, slug: 'samsun', name: 'Samsun', region: 'Karadeniz' },
  { plate: 56, slug: 'siirt', name: 'Siirt', region: 'Güneydoğu Anadolu' },
  { plate: 57, slug: 'sinop', name: 'Sinop', region: 'Karadeniz' },
  { plate: 58, slug: 'sivas', name: 'Sivas', region: 'İç Anadolu' },
  { plate: 59, slug: 'tekirdag', name: 'Tekirdağ', region: 'Marmara' },
  { plate: 60, slug: 'tokat', name: 'Tokat', region: 'Karadeniz' },
  { plate: 61, slug: 'trabzon', name: 'Trabzon', region: 'Karadeniz' },
  { plate: 62, slug: 'tunceli', name: 'Tunceli', region: 'Doğu Anadolu' },
  { plate: 63, slug: 'sanliurfa', name: 'Şanlıurfa', region: 'Güneydoğu Anadolu' },
  { plate: 64, slug: 'usak', name: 'Uşak', region: 'Ege' },
  { plate: 65, slug: 'van', name: 'Van', region: 'Doğu Anadolu' },
  { plate: 66, slug: 'yozgat', name: 'Yozgat', region: 'İç Anadolu' },
  { plate: 67, slug: 'zonguldak', name: 'Zonguldak', region: 'Karadeniz' },
  { plate: 68, slug: 'aksaray', name: 'Aksaray', region: 'İç Anadolu' },
  { plate: 69, slug: 'bayburt', name: 'Bayburt', region: 'Karadeniz' },
  { plate: 70, slug: 'karaman', name: 'Karaman', region: 'İç Anadolu' },
  { plate: 71, slug: 'kirikkale', name: 'Kırıkkale', region: 'İç Anadolu' },
  { plate: 72, slug: 'batman', name: 'Batman', region: 'Güneydoğu Anadolu' },
  { plate: 73, slug: 'sirnak', name: 'Şırnak', region: 'Güneydoğu Anadolu' },
  { plate: 74, slug: 'bartin', name: 'Bartın', region: 'Karadeniz' },
  { plate: 75, slug: 'ardahan', name: 'Ardahan', region: 'Doğu Anadolu' },
  { plate: 76, slug: 'igdir', name: 'Iğdır', region: 'Doğu Anadolu' },
  { plate: 77, slug: 'yalova', name: 'Yalova', region: 'Marmara' },
  { plate: 78, slug: 'karabuk', name: 'Karabük', region: 'Karadeniz' },
  { plate: 79, slug: 'kilis', name: 'Kilis', region: 'Güneydoğu Anadolu' },
  { plate: 80, slug: 'osmaniye', name: 'Osmaniye', region: 'Akdeniz' },
  { plate: 81, slug: 'duzce', name: 'Düzce', region: 'Karadeniz' }
] as const;

/** Yurt dışı ve online — Türkiye dışı ama desteklenen konumlar */
export const NON_PROVINCE_LOCATIONS: Readonly<Record<string, string>> = {
  online: 'Online',
  kibris: 'Kıbrıs',
  baku: 'Bakü',
  londra: 'Londra',
  berlin: 'Berlin',
  stuttgart: 'Stuttgart',
  muenchen: 'Münih',
  paris: 'Paris',
  dubai: 'Dubai'
};

/**
 * Sık görülen ilçe / bölge adları → il slug'ı. Kaynak platformlar etkinliği
 * çoğu zaman ilçe adıyla (Bodrum, Çeşme, Kapadokya…) listeler.
 */
export const DISTRICT_TO_PROVINCE: Readonly<Record<string, string>> = {
  // İstanbul
  kadikoy: 'istanbul', besiktas: 'istanbul', sisli: 'istanbul', beyoglu: 'istanbul',
  uskudar: 'istanbul', sariyer: 'istanbul', atasehir: 'istanbul', bakirkoy: 'istanbul',
  maslak: 'istanbul', harbiye: 'istanbul', taksim: 'istanbul', kartal: 'istanbul',
  // Ankara / İzmir
  cankaya: 'ankara', kizilay: 'ankara',
  cesme: 'izmir', alacati: 'izmir', foca: 'izmir', seferihisar: 'izmir', bornova: 'izmir',
  karsiyaka: 'izmir', alsancak: 'izmir', urla: 'izmir',
  // Muğla
  bodrum: 'mugla', marmaris: 'mugla', dalaman: 'mugla', koycegiz: 'mugla', akyaka: 'mugla',
  gumusluk: 'mugla', turgutreis: 'mugla', fethiye: 'mugla', datca: 'mugla', gokova: 'mugla',
  yalikavak: 'mugla', gocek: 'mugla', oludeniz: 'mugla',
  // Antalya
  alanya: 'antalya', manavgat: 'antalya', konyaalti: 'antalya', lara: 'antalya', kaleici: 'antalya', side: 'antalya', belek: 'antalya', kas: 'antalya',
  kemer: 'antalya', kalkan: 'antalya',
  // Diğer
  kusadasi: 'aydin', didim: 'aydin',
  ayvalik: 'balikesir', bandirma: 'balikesir', cunda: 'balikesir',
  bozcaada: 'canakkale', gokceada: 'canakkale', assos: 'canakkale', biga: 'canakkale',
  gelibolu: 'canakkale', ayvacik: 'canakkale', eceabat: 'canakkale',
  urgup: 'nevsehir', goreme: 'nevsehir', avanos: 'nevsehir', uchisar: 'nevsehir',
  pamukkale: 'denizli',
  sapanca: 'sakarya',
  amasra: 'bartin',
  safranbolu: 'karabuk',
  antakya: 'hatay', iskenderun: 'hatay', arsuz: 'hatay',
  izmit: 'kocaeli', gebze: 'kocaeli',
  kesan: 'edirne', enez: 'edirne',
  uludag: 'bursa', mudanya: 'bursa',
  icel: 'mersin', tarsus: 'mersin',
  afyonkarahisar: 'afyon',
  maras: 'kahramanmaras', urfa: 'sanliurfa', antep: 'gaziantep'
};

/**
 * Birden fazla ile yayılan bölge adları: tek bir ile OTOMATİK atanmaz.
 * Mekan / açık adres gibi daha güçlü bir kanıt yoksa konum belirsiz sayılır.
 */
export const MULTI_PROVINCE_REGIONS: Readonly<Record<string, readonly string[]>> = {
  kapadokya: ['nevsehir', 'kayseri', 'aksaray', 'nigde', 'kirsehir'],
  cappadocia: ['nevsehir', 'kayseri', 'aksaray', 'nigde', 'kirsehir'],
  trakya: ['edirne', 'kirklareli', 'tekirdag', 'istanbul', 'canakkale'],
  saros: ['edirne', 'canakkale'],
  'saros-korfezi': ['edirne', 'canakkale'],
  karadeniz: ['samsun', 'trabzon', 'rize', 'ordu', 'giresun', 'sinop', 'zonguldak', 'bartin', 'artvin'],
  ege: ['izmir', 'aydin', 'mugla', 'manisa', 'denizli', 'usak', 'kutahya', 'afyon'],
  'guneydogu': ['gaziantep', 'sanliurfa', 'diyarbakir', 'mardin', 'batman', 'siirt', 'sirnak', 'adiyaman', 'kilis'],
  'bati-karadeniz': ['zonguldak', 'bartin', 'karabuk', 'kastamonu', 'bolu', 'duzce']
};

/** Türkçe karakterleri sadeleştirip slug anahtarı üretir. */
export function toLocationKey(input: string): string {
  return input
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const BY_SLUG = new Map(TURKEY_PROVINCES.map((p) => [p.slug, p]));
const BY_KEY = new Map(TURKEY_PROVINCES.map((p) => [toLocationKey(p.name), p]));

/** Girdi çok illi bir bölge adıysa aday illeri döner (yoksa null). */
export function multiProvinceCandidates(input?: string | null): readonly string[] | null {
  if (!input?.trim()) return null;
  return MULTI_PROVINCE_REGIONS[toLocationKey(input)] ?? null;
}

export interface ResolvedLocation {
  slug: string;
  name: string;
  /** 'province' = 81 ilden biri; 'district' = ilçe adından il bulundu; 'other' = yurt dışı/online */
  kind: 'province' | 'district' | 'other';
  province?: Province;
}

/**
 * Serbest metin (il, ilçe, slug, Türkçe/ASCII) → bilinen konum. Bilinmeyen
 * girdi için `null` döner; çağıran asla sessizce İstanbul'a düşmemelidir.
 */
export function resolveLocation(input?: string | null): ResolvedLocation | null {
  if (!input?.trim()) return null;
  const key = toLocationKey(input);
  if (!key) return null;
  if (MULTI_PROVINCE_REGIONS[key]) return null; // çok illi bölge: tek ile atanmaz

  const province = BY_SLUG.get(key) ?? BY_KEY.get(key);
  if (province) return { slug: province.slug, name: province.name, kind: 'province', province };

  if (NON_PROVINCE_LOCATIONS[key]) {
    return { slug: key, name: NON_PROVINCE_LOCATIONS[key], kind: 'other' };
  }

  const districtProvince = DISTRICT_TO_PROVINCE[key];
  if (districtProvince) {
    const p = BY_SLUG.get(districtProvince)!;
    return { slug: p.slug, name: p.name, kind: 'district', province: p };
  }

  // "Bodrum, Muğla" / "Kadıköy - İstanbul" gibi bileşik girdiler: parçaları dene (sondan başa)
  const parts = input.split(/[,/|–-]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length > 1) {
    for (const part of parts.reverse()) {
      const r = resolveLocation(part);
      if (r) return r;
    }
  }
  return null;
}

export function isKnownLocationSlug(slug: string): boolean {
  return BY_SLUG.has(slug) || slug in NON_PROVINCE_LOCATIONS;
}

export function getProvinceBySlug(slug: string): Province | undefined {
  return BY_SLUG.get(slug);
}
