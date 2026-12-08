/**
 * Firebase Auth SDK'sına tembel erişim (GÖREV 08.1).
 *
 * AuthProvider her sayfada mount olur; SDK'yı statik import etmek ~40 KiB gzip'i
 * her sayfanın kritik JS'ine ekliyordu. Buradaki sarmalayıcılar aynı imzayı korur,
 * SDK'yı ilk çağrıda bir kez yükler (tek Promise — eşzamanlı çağrılar aynı
 * modülü bekler). Auth mantığı ve doğrulama (sunucu tarafı oturum) değişmez.
 */
import type * as Runtime from '@/lib/firebase/auth-runtime';

type RuntimeModule = typeof Runtime;

let runtimePromise: Promise<RuntimeModule> | null = null;
const RETRY_DELAY_MS = 600;
let requested = false;
const requestListeners = new Set<() => void>();

/**
 * GÖREV 08.2: SDK ilk kez talep edildiğinde (herhangi bir auth çağrısı) bildirim.
 * AuthProvider anonim ziyaretçide SDK'yı bekletirken bununla uyanır.
 */
export function onAuthRuntimeRequested(cb: () => void): () => void {
  if (requested) {
    cb();
    return () => undefined;
  }
  requestListeners.add(cb);
  return () => requestListeners.delete(cb);
}

export function loadAuthRuntime(): Promise<RuntimeModule> {
  if (!requested) {
    requested = true;
    for (const cb of [...requestListeners]) cb();
    requestListeners.clear();
  }
  if (!runtimePromise) {
    const importRuntime = () => import('@/lib/firebase/auth-runtime');
    runtimePromise = importRuntime()
      // GÖREV 08.2: SDK artık ilk kez kullanıcı eyleminde (giriş tıklaması) yüklenebilir;
      // tek seferlik geçici ağ hatası girişi bozmasın diye kısa beklemeyle bir kez yeniden dene.
      .catch(() => new Promise<void>((r) => setTimeout(r, RETRY_DELAY_MS)).then(importRuntime))
      .catch((err) => {
        // Yine başarısızsa bir sonraki çağrı yeniden denesin (kalıcı reddedilmiş Promise tutma).
        runtimePromise = null;
        throw err;
      });
  }
  return runtimePromise;
}

type Fn = (...args: never[]) => unknown;
function lazy<K extends { [P in keyof RuntimeModule]: RuntimeModule[P] extends Fn ? P : never }[keyof RuntimeModule]>(
  name: K
) {
  return (async (...args: Parameters<RuntimeModule[K]>) => {
    const rt = await loadAuthRuntime();
    return (rt[name] as (...a: Parameters<RuntimeModule[K]>) => unknown)(...args);
  }) as (...args: Parameters<RuntimeModule[K]>) => Promise<Awaited<ReturnType<RuntimeModule[K]>>>;
}

export const signInWithEmailAndPassword = lazy('signInWithEmailAndPassword');
export const createUserWithEmailAndPassword = lazy('createUserWithEmailAndPassword');
export const firebaseSignOut = lazy('signOut');
export const sendPasswordResetEmail = lazy('sendPasswordResetEmail');
export const sendEmailVerification = lazy('sendEmailVerification');
export const updateProfile = lazy('updateProfile');
export const reauthenticateWithCredential = lazy('reauthenticateWithCredential');
export const updatePassword = lazy('updatePassword');
export const ensureAuthReady = lazy('ensureAuthReady');
export const alignFirebaseWithSessionCookie = lazy('alignFirebaseWithSessionCookie');

/** Senkron getFirebaseAuth yerine: SDK yüklendikten sonra Auth örneği. */
export const getFirebaseAuthAsync = lazy('getFirebaseAuth');
