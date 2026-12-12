import {
  User,
  MultiFactorError,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  multiFactor,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import { requiresLegacyTotp } from './authStateMachine';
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
        if (getFirebaseServices().auth?.currentUser === user) await signOutUser();
      } catch {
        // Ignore sign-out errors while clearing stale session
      }
      return false;
    }
    throw err;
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

export function getTotpSignInChallenge(error: unknown) {
  const { auth } = getFirebaseServices();
  if (!auth || typeof error !== 'object' || error === null ||
      (error as { code?: string }).code !== 'auth/multi-factor-auth-required') {
    return null;
  }
  const resolver = getMultiFactorResolver(auth, error as MultiFactorError);
  const factors = resolver.hints.filter(
    (factor) => factor.factorId === TotpMultiFactorGenerator.FACTOR_ID
  );
  if (factors.length === 0) throw new Error('This second-factor method is unavailable on this device.');
  return {
    factors,
    async verify(factorId: string, code: string) {
      if (!factors.some((factor) => factor.uid === factorId)) {
        throw new Error('Select an enrolled authenticator.');
      }
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(factorId, code);
      return (await resolver.resolveSignIn(assertion)).user;
    },
  };
}

export async function hasProviderTotp(user: User): Promise<boolean> {
  const { claims } = await user.getIdTokenResult();
  const firebase = claims.firebase as { sign_in_second_factor?: string } | undefined;
  const hasTotp = firebase?.sign_in_second_factor === TotpMultiFactorGenerator.FACTOR_ID;
  if (!hasTotp && multiFactor(user).enrolledFactors.length > 0) {
    throw new Error('Sign out and sign in again with your enrolled authenticator.');
  }
  return hasTotp;
}

export async function signUpWithEmail(
  email: string,
  password: string
): Promise<User> {
  const { auth, db, isConfigured } = getFirebaseServices();
  if (!isConfigured || !auth || !db) {
    throw new Error(
      'Firebase is not configured. Set EXPO_PUBLIC_USE_FIREBASE_EMULATOR=true or EXPO_PUBLIC_FIREBASE_* environment variables.'
    );
  }
  const cred = await createUserWithEmailAndPassword(
    auth,
    email.trim(),
    password
  );
  const profile = doc(db, 'users', cred.user.uid);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(profile);
    if (auth.currentUser?.uid !== cred.user.uid) throw new Error('The account changed.');
    if (!current.exists()) {
      transaction.set(profile, { email: cred.user.email, createdAt: serverTimestamp() });
    }
  });
  await sendEmailVerification(cred.user);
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
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== 'auth/user-not-found') {
      throw err;
    }
  }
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
  const snap = await getDocFromServer(doc(db, 'users', uid));
  if (snap.metadata.hasPendingWrites) {
    throw new Error('Your account security settings are waiting to sync.');
  }
  const data = snap.data();
  return {
    twoFactorEnabled: requiresLegacyTotp(data),
    biometricsEnabled: data?.biometricsEnabled === true,
  };
}
