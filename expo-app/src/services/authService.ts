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
    return { twoFactorEnabled: false, biometricsEnabled: false };
  }
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) {
      return { twoFactorEnabled: false, biometricsEnabled: false };
    }
    const data = snap.data();
    return {
      twoFactorEnabled: data?.twoFactorEnabled === true,
      biometricsEnabled: data?.biometricsEnabled === true,
    };
  } catch {
    return { twoFactorEnabled: false, biometricsEnabled: false };
  }
}
