'use client';

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
  type ReactNode
} from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { isFirebaseConfigured } from '@/lib/firebase/config';
import {
  loadAuthRuntime,
  onAuthRuntimeRequested,
  ensureAuthReady,
  getFirebaseAuthAsync,
  firebaseSignOut,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  reauthenticateWithCredential,
  updatePassword,
  alignFirebaseWithSessionCookie
} from '@/lib/firebase/lazy-auth';
import {
  establishClientSessionWithRetry,
  establishPanelClientSessionWithRetry,
  SessionEstablishError
} from '@/lib/auth/client-session';
import { getFirebaseAuthErrorMessage } from '@/lib/firebase/auth-errors';
import {
  hasPersistedFirebaseUser,
  hasServerSession,
  isOAuthRedirectPending,
  shouldLoadAuthSdkNow
} from '@/lib/auth/auth-sdk-gate';
import { clearAuthTransientStorage, clearExplicitLogoutMark, isExplicitLogoutActive, markExplicitLogout } from '@/lib/auth/logout-cleanup';
import {
  clearGlobalLogoutMarker,
  isGlobalLogoutActive,
  markGlobalLogout
} from '@/lib/auth/global-logout';
import { clearAllServerSessions } from '@/lib/auth/clear-server-sessions';
import { isGateAuthContext, isPanelAuthContext } from '@/lib/auth/panel-auth-context';
import { detectNativeAppSync } from '@/lib/tracking/platform';
import {
  fetchPanelSessionUser,
  fetchSessionUser
} from '@/lib/auth/session-profile';
import { panelLoginHref } from '@/lib/config/domain';
import type { User } from '@/types';
import { ROLES } from '@/lib/auth/roles';

interface AuthContextValue {
  user: User | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  sessionReady: boolean;
  sessionError: string | null;
  isConfigured: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signInWithGoogle: () => Promise<import('@/lib/firebase/google-auth').GoogleSignInResult>;
  signInWithApple: () => Promise<import('@/lib/firebase/apple-auth').AppleSignInResult>;
  signOut: () => Promise<void>;
  signOutPanel: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  syncSession: () => Promise<boolean>;
}

/** Tembel Auth SDK yüklemesi başarısız olursa: 2 sn, 4 sn, 8 sn sonra yeniden dene. */
const AUTH_INIT_MAX_RETRIES = 3;
const AUTH_INIT_RETRY_BASE_MS = 2_000;

const AuthContext = createContext<AuthContextValue | null>(null);

async function fetchUserProfile(
  firebaseUser: FirebaseUser,
  endpoint = '/api/auth/me'
): Promise<User> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(endpoint, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' }
      });
      if (res.ok) {
        const data = await res.json();
        if (data.user && data.user.uid === firebaseUser.uid) {
          return data.user;
        }
      }
    } catch {
      // retry
    }
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }

  return buildFallbackUser(firebaseUser);
}

function buildFallbackUser(firebaseUser: FirebaseUser): User {
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email || '',
    displayName: firebaseUser.displayName || '',
    photoURL: firebaseUser.photoURL || undefined,
    role: ROLES.USER,
    favorites: [],
    following: [],
    createdAt: new Date(),
    updatedAt: new Date()
  };
}

async function handleSignedInUser(
  fbUser: FirebaseUser,
  opts?: { isSigningOut?: () => boolean }
): Promise<{ profile: User; sessionReady: boolean; sessionError?: string }> {
  if (opts?.isSigningOut?.() || isExplicitLogoutActive() || isGlobalLogoutActive()) {
    return { profile: buildFallbackUser(fbUser), sessionReady: false };
  }

  const panelContext = isPanelAuthContext();
  const sessionEndpoint = panelContext
    ? '/api/auth/panel-session'
    : '/api/auth/session';
  const profileEndpoint = panelContext ? '/api/auth/panel-me' : '/api/auth/me';
  const establishSession = panelContext
    ? establishPanelClientSessionWithRetry
    : establishClientSessionWithRetry;

  const existingSession = panelContext
    ? await fetchPanelSessionUser()
    : await fetchSessionUser();
  if (existingSession?.uid === fbUser.uid) {
    const profile = await fetchUserProfile(fbUser, profileEndpoint);
    clearExplicitLogoutMark();
    clearGlobalLogoutMarker();
    return { profile, sessionReady: true };
  }

  try {
    if (opts?.isSigningOut?.()) {
      return { profile: buildFallbackUser(fbUser), sessionReady: false };
    }
    await establishSession(fbUser);
    if (opts?.isSigningOut?.()) {
      return { profile: buildFallbackUser(fbUser), sessionReady: false };
    }
    const profile = await fetchUserProfile(fbUser, profileEndpoint);
    clearExplicitLogoutMark();
    clearGlobalLogoutMarker();
    return { profile, sessionReady: true };
  } catch (err) {
    const isRateLimited =
      err instanceof SessionEstablishError && err.code === 'rate_limited';

    // Doğrulanmamış e-posta mevcut bir hesaba bağlanmaya çalışıyor:
    // doğrulama e-postası gönder, sunucu oturumu açma.
    if (err instanceof SessionEstablishError && err.code === 'EMAIL_NOT_VERIFIED') {
      try {
        await sendEmailVerification(fbUser);
      } catch {
        // ignore (ör. too-many-requests)
      }
      // Firebase oturumu kapatılmaz: aksi halde onAuthStateChanged(null) hata
      // mesajını siler. Sunucu oturumu (çerez) zaten verilmedi.
      return {
        profile: buildFallbackUser(fbUser),
        sessionReady: false,
        sessionError: err.message
      };
    }

    // Panelde başarısız establish sonrası çerezi silme — middleware /giris'e atar,
    // PanelAuthRedirect geri gönderir → sürekli sayfa yenileme.
    if (!isRateLimited && !panelContext) {
      try {
        await fetch(sessionEndpoint, { method: 'DELETE', credentials: 'same-origin' });
      } catch {
        // ignore
      }
    }

    // Panel: mevcut çerez hâlâ geçerliyse sessionReady bırak
    if (panelContext) {
      const stillValid = await fetchPanelSessionUser();
      if (stillValid?.uid === fbUser.uid) {
        const profile = await fetchUserProfile(fbUser, profileEndpoint);
        clearExplicitLogoutMark();
        clearGlobalLogoutMarker();
        return { profile, sessionReady: true };
      }
    }

    const sessionError =
      err instanceof SessionEstablishError
        ? err.code === 'firebase_admin_missing'
          ? 'Sunucuda Firebase Admin yapılandırması eksik. Vercel ortam değişkenlerini kontrol edin.'
          : err.message
        : 'Oturum oluşturulamadı';
    return { profile: buildFallbackUser(fbUser), sessionReady: false, sessionError };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  /** Auth SDK chunk'ı yüklenemezse (ağ) sınırlı yeniden deneme sayacı. */
  const [authInitAttempt, setAuthInitAttempt] = useState(0);
  const isConfigured = isFirebaseConfigured();
  const authGenerationRef = useRef(0);
  const signingOutRef = useRef(false);

  const isStaleAuth = useCallback(
    (generation: number, uid: string, currentUid: string | undefined) =>
      authGenerationRef.current !== generation || currentUid !== uid,
    []
  );

  useEffect(() => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }

    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let stopWaiting: (() => void) | undefined;

    // GÖREV 08.2: anonim ziyaretçide SDK'yı indirme (bkz. lib/auth/auth-sdk-gate.ts).
    // Herhangi bir auth çağrısı (giriş formu vb.) veya sekme görünür olduğunda
    // sinyallerin değişmesi (başka sekmede giriş) SDK'yı yükler.
    const sdkNeeded = new Promise<void>((resolve) => {
      let done = false;
      const go = () => {
        if (done) return;
        done = true;
        stopWaiting?.();
        resolve();
      };
      const check = () =>
        shouldLoadAuthSdkNow({
          // window.Capacitor web'de de tanımlı (@capacitor/core); yalnızca gerçek native kabuk sayılır
          isNative: detectNativeAppSync(),
          isGateOrPanel: isGateAuthContext() || isPanelAuthContext(),
          oauthRedirectPending: isOAuthRedirectPending(),
          hasPersistedFirebaseUser,
          hasServerSession
        }).then((now) => {
          if (now) go();
          return now;
        });
      const offRequest = onAuthRuntimeRequested(go);
      const onVisible = () => {
        if (document.visibilityState === 'visible') void check();
      };
      document.addEventListener('visibilitychange', onVisible);
      stopWaiting = () => {
        offRequest();
        document.removeEventListener('visibilitychange', onVisible);
      };
      void check().then((now) => {
        if (!now && !done && !cancelled) {
          // Anonim: kimlik durumu bilinir (kullanıcı yok), SDK bekletilir
          setLoading(false);
        }
      });
    });

    const startAuth = () => {
      void Promise.all([
        getFirebaseAuthAsync(),
        import('@/lib/firebase/google-auth'),
        import('@/lib/firebase/apple-auth')
      ]).then(async ([auth, googleAuth, appleAuth]) => {
        // Not: consumeOAuthRedirectResult artık burada doğrudan/koşulsuz
        // çağrılmıyor. finishGoogleRedirectSignIn / finishAppleRedirectSignIn
        // zaten bunu (oauth-redirect.ts'deki paylaşılan cache üzerinden)
        // çağırıyor ve Capacitor'da (native) isCapacitor() kontrolüyle
        // tamamen atlıyor. Burada doğrudan çağırmak, native'de ATT reddedilmiş
        // olsa bile Firebase'in redirect-resolver iframe/çerez mekanizmasını
        // tetikleyip App Store Guideline 5.1.1(iv) ihlaline yol açıyordu.
        try {
          const [googleError, appleError] = await Promise.all([
            googleAuth.finishGoogleRedirectSignIn(auth),
            appleAuth.finishAppleRedirectSignIn(auth)
          ]);
          const redirectError = googleError ?? appleError;
          if (!cancelled && redirectError) {
            setSessionError(redirectError);
            if (googleError) {
              const { storeGoogleAuthError } = await import(
                '@/components/auth/google-auth-init'
              );
              storeGoogleAuthError(googleError);
            }
            if (appleError) {
              const { storeAppleAuthError } = await import(
                '@/components/auth/apple-auth-init'
              );
              storeAppleAuthError(appleError);
            }
          }
        } catch (err) {
          if (!cancelled) {
            setSessionError(
              getFirebaseAuthErrorMessage(err, 'Sosyal giriş başarısız oldu')
            );
          }
        }
      }).catch(() => {
        // SDK chunk'ı yüklenemedi (ağ). Aşağıdaki abonelik yolu yeniden dener.
      });

      void Promise.all([ensureAuthReady(), loadAuthRuntime()]).then(([readyAuth, rt]) => {
        if (cancelled) return;

        unsubscribe = rt.onAuthStateChanged(readyAuth, (fbUser) => {
          void (async () => {
            if (signingOutRef.current) {
              if (!fbUser) {
                authGenerationRef.current += 1;
                setFirebaseUser(null);
                setUser(null);
                setSessionReady(false);
                setSessionError(null);
                setLoading(false);
              }
              return;
            }

            if (isExplicitLogoutActive() || isGlobalLogoutActive()) {
              if (fbUser) {
                try {
                  await firebaseSignOut(readyAuth);
                } catch {
                  // ignore
                }
              }
              await clearAllServerSessions();
              authGenerationRef.current += 1;
              setFirebaseUser(null);
              setUser(null);
              setSessionReady(false);
              setSessionError(null);
              setLoading(false);
              return;
            }

            // Kapı terminali: panel_session (kapı kodu) kaynak gerçektir.
            // Ana site Firebase oturum kurma/silme akışı kapı çerezini bozmasın.
            if (isGateAuthContext()) {
              const gateSession = await fetchPanelSessionUser();
              if (gateSession) {
                authGenerationRef.current += 1;
                setFirebaseUser(fbUser);
                setUser(gateSession);
                setSessionReady(true);
                setSessionError(null);
                setLoading(false);
                return;
              }
              // Kapı host'ta oturum yoksa da establish/clear çalıştırma
              authGenerationRef.current += 1;
              setFirebaseUser(fbUser);
              setLoading(false);
              return;
            }

            const alignedUser = await alignFirebaseWithSessionCookie(
              readyAuth,
              fbUser
            );

            if (signingOutRef.current) {
              if (!readyAuth.currentUser) {
                authGenerationRef.current += 1;
                setFirebaseUser(null);
                setUser(null);
                setSessionReady(false);
                setSessionError(null);
                setLoading(false);
              }
              return;
            }

            // align kaynak gerçek — eski fbUser referansına düşme (çıkış sonrası diriliş)
            if (alignedUser && fbUser && alignedUser.uid !== fbUser.uid) {
              return;
            }

            const activeUser = alignedUser;
            const panelContext = isPanelAuthContext();
            const sessionUser = panelContext
              ? await fetchPanelSessionUser()
              : await fetchSessionUser();
            // Diğer yüzeyde kalan SSO çerezi
            const anySessionUser =
              sessionUser ??
              (panelContext
                ? await fetchSessionUser()
                : await fetchPanelSessionUser());

            if (signingOutRef.current) {
              if (!readyAuth.currentUser) {
                authGenerationRef.current += 1;
                setFirebaseUser(null);
                setUser(null);
                setSessionReady(false);
                setSessionError(null);
                setLoading(false);
              }
              return;
            }

            if (!activeUser && anySessionUser) {
              if (isExplicitLogoutActive()) {
                await clearAllServerSessions();
                authGenerationRef.current += 1;
                setFirebaseUser(null);
                setUser(null);
                setSessionReady(false);
                setSessionError(null);
                setLoading(false);
                return;
              }

              const synced = await alignFirebaseWithSessionCookie(readyAuth, null);
              if (synced) return;
              if (isExplicitLogoutActive()) {
                await clearAllServerSessions();
                setUser(null);
                setSessionReady(false);
                setSessionError(null);
                setLoading(false);
                return;
              }
              setUser(anySessionUser);
              setSessionReady(true);
              setSessionError(null);
              setLoading(false);
              return;
            }

            if (activeUser) {
              const generation = ++authGenerationRef.current;
              const uid = activeUser.uid;

              setFirebaseUser(activeUser);
              setUser(buildFallbackUser(activeUser));
              setSessionReady(false);
              setSessionError(null);
              setLoading(false);

              void handleSignedInUser(activeUser, {
                isSigningOut: () => signingOutRef.current
              }).then(({ profile, sessionReady: ready, sessionError: err }) => {
                if (signingOutRef.current) return;
                const currentUid = readyAuth.currentUser?.uid;
                if (isStaleAuth(generation, uid, currentUid)) return;
                if (profile.uid !== uid) return;

                setUser(profile);
                setSessionReady(ready);
                setSessionError(err ?? null);
              });
            } else {
              authGenerationRef.current += 1;
              setFirebaseUser(null);
              setUser(null);
              setSessionReady(false);
              setSessionError(null);
              setLoading(false);
            }
          })();
        });
      }).catch(() => {
        // GÖREV 08.2: tembel Auth SDK chunk'ı yüklenemedi (ağ kesintisi / dağıtım
        // değişimi). Yakalanmamış hata bırakma; yükleniyor durumunda takılı kalma.
        // Sunucu oturumu (HMAC çerez) etkilenmez; kimlik durumu bilinene kadar
        // kullanıcı anonim görünür. Sınırlı geri çekilmeli yeniden deneme yapılır;
        // giriş/çıkış gibi kullanıcı eylemleri SDK'yı zaten yeniden yükler.
        if (cancelled) return;
        setLoading(false);
        if (authInitAttempt < AUTH_INIT_MAX_RETRIES) {
          retryTimer = setTimeout(
            () => setAuthInitAttempt((n) => n + 1),
            AUTH_INIT_RETRY_BASE_MS * 2 ** authInitAttempt
          );
        }
      });
    };

    void sdkNeeded.then(() => {
      if (!cancelled) startAuth();
    });

    return () => {
      cancelled = true;
      stopWaiting?.();
      if (retryTimer) clearTimeout(retryTimer);
      unsubscribe?.();
    };
  }, [isConfigured, isStaleAuth, authInitAttempt]);

  // Diğer sekme/alt alandan çıkış — görünür olunca çerez durumunu kontrol et
  useEffect(() => {
    if (!isConfigured) return;

    const syncLogoutFromCookies = () => {
      if (document.visibilityState !== 'visible') return;
      if (signingOutRef.current) return;
      if (isExplicitLogoutActive() || isGlobalLogoutActive()) {
        void (async () => {
          signingOutRef.current = true;
          try {
            const auth = await getFirebaseAuthAsync();
            if (auth.currentUser) await firebaseSignOut(auth);
          } catch {
            // ignore
          }
          authGenerationRef.current += 1;
          setFirebaseUser(null);
          setUser(null);
          setSessionReady(false);
          setSessionError(null);
          setLoading(false);
          setTimeout(() => {
            signingOutRef.current = false;
          }, 500);
        })();
        return;
      }

      void (async () => {
        if (isGateAuthContext()) {
          const gate = await fetchPanelSessionUser();
          if (!gate && (user || firebaseUser)) {
            // Kapı oturumu gerçekten yoksa UI temizle — cookie silme yok
            authGenerationRef.current += 1;
            setFirebaseUser(null);
            setUser(null);
            setSessionReady(false);
            setSessionError(null);
          }
          return;
        }

        const panelContext = isPanelAuthContext();
        const me = panelContext
          ? await fetchPanelSessionUser()
          : await fetchSessionUser();
        const other = me
          ? null
          : panelContext
            ? await fetchSessionUser()
            : await fetchPanelSessionUser();
        if (!me && !other && (user || firebaseUser)) {
          try {
            const auth = await getFirebaseAuthAsync();
            if (auth.currentUser) await firebaseSignOut(auth);
          } catch {
            // ignore
          }
          authGenerationRef.current += 1;
          setFirebaseUser(null);
          setUser(null);
          setSessionReady(false);
          setSessionError(null);
        }
      })();
    };

    document.addEventListener('visibilitychange', syncLogoutFromCookies);
    window.addEventListener('focus', syncLogoutFromCookies);
    return () => {
      document.removeEventListener('visibilitychange', syncLogoutFromCookies);
      window.removeEventListener('focus', syncLogoutFromCookies);
    };
  }, [isConfigured, user, firebaseUser]);

  const signIn = useCallback(async (email: string, password: string) => {
    signingOutRef.current = false;
    const auth = await ensureAuthReady();
    await clearAllServerSessions();
    if (auth.currentUser) {
      try {
        await firebaseSignOut(auth);
      } catch {
        // ignore
      }
    }
    clearExplicitLogoutMark();
    clearGlobalLogoutMarker();
    await signInWithEmailAndPassword(auth, email, password);
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, displayName: string) => {
      clearExplicitLogoutMark();
      clearGlobalLogoutMarker();
      signingOutRef.current = false;
      const auth = await ensureAuthReady();
      const credential = await createUserWithEmailAndPassword(
        auth,
        email,
        password
      );
      await updateProfile(credential.user, { displayName });
      try {
        await sendEmailVerification(credential.user);
      } catch {
        // doğrulama e-postası gönderilemese de kayıt tamamlanır
      }
    },
    []
  );

  const signInWithGoogle = useCallback(async () => {
    signingOutRef.current = false;
    const auth = await ensureAuthReady();
    // Eski IndexedDB + stale panel_session yeni hesabı ezmesin
    await clearAllServerSessions();
    if (auth.currentUser) {
      try {
        await firebaseSignOut(auth);
      } catch {
        // ignore
      }
    }
    clearExplicitLogoutMark();
    clearGlobalLogoutMarker();
    const { signInWithGoogle: googleSignIn } = await import(
      '@/lib/firebase/google-auth'
    );
    return googleSignIn(auth);
  }, []);

  const signInWithApple = useCallback(async () => {
    signingOutRef.current = false;
    const auth = await ensureAuthReady();
    await clearAllServerSessions();
    if (auth.currentUser) {
      try {
        await firebaseSignOut(auth);
      } catch {
        // ignore
      }
    }
    clearExplicitLogoutMark();
    clearGlobalLogoutMarker();
    const { signInWithApple: appleSignIn } = await import(
      '@/lib/firebase/apple-auth'
    );
    return appleSignIn(auth);
  }, []);

  const syncSession = useCallback(async (): Promise<boolean> => {
    if (signingOutRef.current) return false;

    const auth = await ensureAuthReady();
    const fbUser = auth.currentUser;
    if (!fbUser) return false;

    const generation = authGenerationRef.current;
    const uid = fbUser.uid;

    setSessionReady(false);
    setSessionError(null);
    const { profile, sessionReady: ready, sessionError: err } =
      await handleSignedInUser(fbUser, {
        isSigningOut: () => signingOutRef.current
      });

    if (isStaleAuth(generation, uid, auth.currentUser?.uid)) return false;
    if (profile.uid !== uid) return false;

    setUser(profile);
    setSessionReady(ready);
    setSessionError(err ?? null);
    return ready;
  }, [isStaleAuth]);

  const signOut = useCallback(async () => {
    signingOutRef.current = true;
    authGenerationRef.current += 1;
    markExplicitLogout();
    markGlobalLogout();
    setUser(null);
    setFirebaseUser(null);
    setSessionReady(false);
    setSessionError(null);
    setLoading(false);
    clearAuthTransientStorage();

    try {
      const auth = await ensureAuthReady();
      await firebaseSignOut(auth);
      await clearAllServerSessions();
    } catch {
      // ignore
    } finally {
      setTimeout(() => {
        if (!isExplicitLogoutActive() && !isGlobalLogoutActive()) {
          signingOutRef.current = false;
        }
      }, 3000);
    }
  }, []);

  const signOutPanel = useCallback(async () => {
    signingOutRef.current = true;
    authGenerationRef.current += 1;
    markExplicitLogout();
    markGlobalLogout();
    setUser(null);
    setFirebaseUser(null);
    setSessionReady(false);
    setSessionError(null);
    setLoading(false);
    clearAuthTransientStorage();

    try {
      const auth = await ensureAuthReady();
      await firebaseSignOut(auth);
      await clearAllServerSessions();
    } catch {
      // ignore
    } finally {
      setTimeout(() => {
        if (!isExplicitLogoutActive() && !isGlobalLogoutActive()) {
          signingOutRef.current = false;
        }
      }, 3000);
    }

    window.location.href = panelLoginHref();
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const auth = await ensureAuthReady();
    await sendPasswordResetEmail(auth, email);
  }, []);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const auth = await ensureAuthReady();
      const fbUser = auth.currentUser;
      if (!fbUser?.email) {
        throw new Error('Giriş gerekli');
      }

      const { EmailAuthProvider } = await loadAuthRuntime();
      const credential = EmailAuthProvider.credential(
        fbUser.email,
        currentPassword
      );
      await reauthenticateWithCredential(fbUser, credential);
      await updatePassword(fbUser, newPassword);
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        loading,
        sessionReady,
        sessionError,
        isConfigured,
        signIn,
        signUp,
        signInWithGoogle,
        signInWithApple,
        signOut,
        signOutPanel,
        resetPassword,
        changePassword,
        syncSession
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
