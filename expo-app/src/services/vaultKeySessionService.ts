import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFirebaseServices } from '../config/firebase';
import {
  UserKeyBundle,
  createUserKeyBundle,
  unwrapRootDEKWithPassword,
  unwrapRootDEKWithRecovery,
} from './userKeyMigrationService';

const ROOT_BUNDLE_DOC = 'rootBundle';

export async function fetchUserKeyBundle(
  uid: string
): Promise<UserKeyBundle | null> {
  const { db } = getFirebaseServices();
  if (!db) {
    throw new Error('Firestore is unavailable.');
  }
  const snap = await getDoc(
    doc(db, 'users', uid, 'privateInheritanceKeys', ROOT_BUNDLE_DOC)
  );
  if (!snap.exists()) return null;
  const data = snap.data() as UserKeyBundle & { keyVersion?: number };
  if (data.keyVersion !== 2 || !data.passwordWrappedRootDEK) {
    return null;
  }
  return data;
}

export async function enrollUserKeyBundle(
  uid: string,
  masterPassword: string,
  recoveryPhrase: string
): Promise<{ bundle: UserKeyBundle; rootDEKBase64: string }> {
  const { db } = getFirebaseServices();
  if (!db) {
    throw new Error('Firestore is unavailable.');
  }
  const { bundle, rootDEKBase64 } = await createUserKeyBundle(
    masterPassword,
    recoveryPhrase
  );
  await setDoc(
    doc(db, 'users', uid, 'privateInheritanceKeys', ROOT_BUNDLE_DOC),
    {
      ...bundle,
      enrolledAt: serverTimestamp(),
    }
  );
  return { bundle, rootDEKBase64 };
}

export async function unlockUserRootKey(
  bundle: UserKeyBundle,
  secret: string,
  mode: 'password' | 'recovery'
): Promise<string> {
  if (mode === 'recovery') {
    return unwrapRootDEKWithRecovery(bundle, secret);
  }
  return unwrapRootDEKWithPassword(bundle, secret);
}
