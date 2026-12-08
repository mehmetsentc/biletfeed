/**
 * GÖREV 08.2 §8 — anonim ziyaretçide Firebase Auth SDK'sını hiç indirmemek.
 *
 * AuthProvider, SDK'yı yalnızca kimlik durumunu çözmesi GEREKTİĞİNDE yükler.
 * Aşağıdaki sinyallerden biri varsa SDK hemen yüklenir (mevcut davranış):
 *  - Capacitor (native) / kapı terminali / organizatör paneli bağlamı
 *  - bekleyen OAuth yönlendirmesi (BiletFeed bayrağı veya Firebase'in kendi pendingRedirect anahtarı)
 *  - Firebase'in IndexedDB'sinde kalıcı kullanıcı kaydı (tarayıcıda giriş yapılmış)
 *  - sunucu oturumu (`/api/auth/me` veya `/api/auth/panel-me` 200)
 * Hiçbiri yoksa ziyaretçi anonimdir: SDK, ilk auth çağrısına (giriş/kayıt formu,
 * sosyal giriş) ya da sekme yeniden görünür olup sinyaller değişene kadar ertelenir.
 *
 * Güvenlik: yetkilendirme tamamen sunucudadır (HMAC çerez + `accounts:lookup`);
 * bu kapı yalnızca istemcinin ne zaman SDK indireceğini belirler. Belirsizlikte
 * (IndexedDB/fetch hatası) SDK YÜKLENİR (fail-open değil, mevcut davranışa düşer).
 */

export type AuthSdkSignals = {
  isNative: boolean;
  isGateOrPanel: boolean;
  oauthRedirectPending: boolean;
  hasPersistedFirebaseUser: () => Promise<boolean>;
  hasServerSession: () => Promise<boolean>;
};

/** Saf karar: true → SDK hemen yüklenmeli. */
export async function shouldLoadAuthSdkNow(s: AuthSdkSignals): Promise<boolean> {
  if (s.isNative || s.isGateOrPanel || s.oauthRedirectPending) return true;
  try {
    if (await s.hasPersistedFirebaseUser()) return true;
  } catch {
    return true;
  }
  try {
    return await s.hasServerSession();
  } catch {
    return true;
  }
}

const FIREBASE_IDB = 'firebaseLocalStorageDb';
const FIREBASE_STORE = 'firebaseLocalStorage';

/** Firebase'in kalıcı oturum deposunda en az bir kayıt var mı? (SDK'sız okuma) */
export async function hasPersistedFirebaseUser(): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  const list = (indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }).databases;
  if (typeof list === 'function') {
    const dbs = await list.call(indexedDB);
    if (!dbs.some((d) => d.name === FIREBASE_IDB)) return false;
  }
  return new Promise<boolean>((resolve, reject) => {
    const req = indexedDB.open(FIREBASE_IDB);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => {
      // Depo yoktu: oluşturmayı iptal et (Firebase kendi şemasıyla açacak)
      req.transaction?.abort();
      resolve(false);
    };
    req.onsuccess = () => {
      const db = req.result;
      try {
        if (!db.objectStoreNames.contains(FIREBASE_STORE)) {
          db.close();
          resolve(false);
          return;
        }
        const count = db.transaction(FIREBASE_STORE, 'readonly').objectStore(FIREBASE_STORE).count();
        count.onsuccess = () => {
          db.close();
          resolve(count.result > 0);
        };
        count.onerror = () => {
          db.close();
          reject(count.error);
        };
      } catch (err) {
        db.close();
        reject(err);
      }
    };
  });
}

export function isOAuthRedirectPending(): boolean {
  try {
    if (localStorage.getItem('bf_google_redirect_pending') || localStorage.getItem('bf_apple_redirect_pending')) return true;
    for (let i = 0; i < sessionStorage.length; i++) {
      if (sessionStorage.key(i)?.startsWith('firebase:pendingRedirect')) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export async function hasServerSession(): Promise<boolean> {
  const ok = async (url: string) => (await fetch(url, { credentials: 'same-origin', cache: 'no-store' })).status === 200;
  const [site, panel] = await Promise.all([ok('/api/auth/me'), ok('/api/auth/panel-me')]);
  return site || panel;
}
