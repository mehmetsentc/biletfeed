/**
 * Firebase Auth çalışma zamanı — YALNIZCA dinamik import ile yüklenir
 * (`lib/firebase/lazy-auth.ts`). Statik import etmeyin: SDK'yı her sayfanın
 * ilk JS paketine geri taşır (GÖREV 08.1).
 */
export {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword
} from 'firebase/auth';
export { getFirebaseAuth, ensureAuthReady } from '@/lib/firebase/client';
export { alignFirebaseWithSessionCookie } from '@/lib/auth/firebase-session-sync';
