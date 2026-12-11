import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFirebaseServices } from '../config/firebase';

export interface UserSecurityState {
  twoFactorEnabled: boolean;
  biometricsEnabled: boolean;
}

const INVALID_SESSION_CODES = new Set([
  'auth/invalid-refresh-token',
  'auth/user-token-expired',
  'auth/user-not-found',
  'auth/user-disabled',
  'auth/invalid-user-token',
  'auth/token-expired',
]);

export function isInvalidSessionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').toLowerCase();
  if (INVALID_SESSION_CODES.has(code)) return true;
  const message = String(
    (err as { message?: unknown }).message || ''
  ).toLowerCase();
  return (
    message.includes('invalid-refresh-token') ||
    message.includes('user-token-expired') ||
    message.includes('invalid-user-token') ||
    message.includes('user-not-found')
  );
}

/**
 * Forces a token refresh and user reload to detect stale persisted sessions
 * (e.g. after Firebase Auth emulator restart). Signs out and returns false
 * when the refresh token or user record is no longer valid.
 */
export async function validateCurrentSession(user: User): Promise<boolean> {
  try {
    await user.getIdToken(true);
    await reload(user);
    return true;
  } catch (err) {
    if (isInvalidSessionError(err)) {
      try {
        await signOutUser();
      } catch {
        // Ignore sign-out errors while clearing stale session
      }
      return false;
    }
    // Preserve session on transient offline/network errors
    return true;
  }
}

export async function signInWithEmail(
  email: string,
  password: string
): Promise<User> {
  const { auth, isConfigured } = getFirebaseServices();
  if (!isConfigured || !auth) {
    throw new Error(
      'Firebase is not configured. Set EXPO_PUBLIC_USE_FIREBASE_EMULATOR=true or EXPO_PUBLIC_FIREBASE_* environment variables.'
    );
  }
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function signUpWithEmail(
  email: string,
  password: string
): Promise<User> {
  const { auth, db, isConfigured } = getFirebaseServices();
  if (!isConfigured || !auth) {
    throw new Error(
      'Firebase is not configured. Set EXPO_PUBLIC_USE_FIREBASE_EMULATOR=true or EXPO_PUBLIC_FIREBASE_* environment variables.'
    );
  }
  const cred = await createUserWithEmailAndPassword(
    auth,
    email.trim(),
    password
  );
  await sendEmailVerification(cred.user);

  if (db) {
    await setDoc(
      doc(db, 'users', cred.user.uid),
      {
        email: cred.user.email,
        createdAt: serverTimestamp(),
        twoFactorEnabled: false,
        biometricsEnabled: false,
      },
      { merge: true }
    );
  }

  return cred.user;
}

export async function sendVerificationEmailToCurrentUser(): Promise<void> {
  const { auth } = getFirebaseServices();
  if (!auth?.currentUser) {
    throw new Error('No authenticated user session.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function reloadCurrentUser(): Promise<User | null> {
  const { auth } = getFirebaseServices();
  if (!auth?.currentUser) return null;
  await reload(auth.currentUser);
  return auth.currentUser;
}

export async function sendPasswordReset(email: string): Promise<void> {
  const { auth, isConfigured } = getFirebaseServices();
  if (!isConfigured || !auth) {
    throw new Error(
      'Firebase is not configured. Set EXPO_PUBLIC_USE_FIREBASE_EMULATOR=true or EXPO_PUBLIC_FIREBASE_* environment variables.'
    );
  }
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutUser(): Promise<void> {
  const { auth } = getFirebaseServices();
  if (auth) {
    await signOut(auth);
  }
}

export function subscribeAuthChanges(
  callback: (user: User | null) => void
): () => void {
  const { auth, isConfigured } = getFirebaseServices();
  if (!isConfigured || !auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export async function fetchUserSecurityState(
  uid: string
): Promise<UserSecurityState> {
  const { db } = getFirebaseServices();
  if (!db) {
    throw new Error('Firestore is unavailable to verify security settings.');
  }
  const snap = await getDoc(doc(db, 'users', uid));
  if (!snap.exists()) {
    return { twoFactorEnabled: false, biometricsEnabled: false };
  }
  const data = snap.data();
  return {
    twoFactorEnabled: data?.twoFactorEnabled === true,
    biometricsEnabled: data?.biometricsEnabled === true,
  };
}
