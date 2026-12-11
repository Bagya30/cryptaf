import { getRandomValues } from 'expo-crypto';
import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import { getFirebaseServices } from '../config/firebase';
import { CryptoService, GCMEnvelopeMap } from './cryptoService';
import {
  UserKeyBundle,
  createUserKeyBundle,
  unwrapRootDEKWithPassword,
  unwrapRootDEKWithRecovery,
} from './userKeyMigrationService';

const ROOT_BUNDLE_DOC = 'rootBundle';
const RECOVERY_PHRASE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const crypto = new CryptoService((length) => getRandomValues(new Uint8Array(length)));

export type VaultKeyBundleLookup =
  | { state: 'absent' }
  | { state: 'unsupported' }
  | { state: 'ready'; bundle: UserKeyBundle };

export class VaultKeyBundleAlreadyExistsError extends Error {
  constructor() {
    super('This account already has a vault key.');
    this.name = 'VaultKeyBundleAlreadyExistsError';
  }
}

export function generateVaultRecoveryPhrase(): string {
  return crypto.generateDEK().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isWrappedKey(value: unknown): value is GCMEnvelopeMap {
  if (typeof value !== 'object' || value === null) return false;
  const envelope = value as Partial<GCMEnvelopeMap>;
  return (
    envelope.v === 2 &&
    typeof envelope.ciphertext === 'string' &&
    envelope.ciphertext.length > 0 &&
    typeof envelope.iv === 'string' &&
    envelope.iv.length > 0
  );
}

export async function fetchUserKeyBundle(uid: string): Promise<VaultKeyBundleLookup> {
  const { db } = getFirebaseServices();
  if (!db) {
    throw new Error('Firestore is unavailable.');
  }
  const snap = await getDocFromServer(
    doc(db, 'users', uid, 'privateInheritanceKeys', ROOT_BUNDLE_DOC)
  );
  if (snap.metadata.hasPendingWrites) {
    throw new Error('Vault key changes are pending.');
  }
  if (!snap.exists()) return { state: 'absent' };
  const data = snap.data();
  if (
    data.keyVersion !== 2 ||
    typeof data.passwordSalt !== 'string' || !data.passwordSalt ||
    typeof data.recoverySalt !== 'string' || !data.recoverySalt ||
    !isWrappedKey(data.passwordWrappedRootDEK) ||
    !isWrappedKey(data.recoveryWrappedRootDEK)
  ) {
    return { state: 'unsupported' };
  }
  return {
    state: 'ready',
    bundle: {
      keyVersion: 2,
      passwordSalt: data.passwordSalt,
      recoverySalt: data.recoverySalt,
      passwordWrappedRootDEK: data.passwordWrappedRootDEK,
      recoveryWrappedRootDEK: data.recoveryWrappedRootDEK,
    },
  };
}

export async function enrollUserKeyBundle(
  uid: string,
  masterPassword: string,
  recoveryPhrase: string,
  savedOffline: boolean
): Promise<{ bundle: UserKeyBundle; rootDEKBase64: string }> {
  if (!savedOffline) {
    throw new Error('Save the recovery phrase offline before enrolling.');
  }
  if (!RECOVERY_PHRASE_PATTERN.test(recoveryPhrase)) {
    throw new Error('Use the generated recovery phrase to enroll.');
  }

  const { db } = getFirebaseServices();
  if (!db) {
    throw new Error('Firestore is unavailable.');
  }
  const { bundle, rootDEKBase64 } = await createUserKeyBundle(
    masterPassword,
    recoveryPhrase,
    crypto
  );
  const bundleRef = doc(db, 'users', uid, 'privateInheritanceKeys', ROOT_BUNDLE_DOC);
  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(bundleRef);
    if (existing.exists()) {
      throw new VaultKeyBundleAlreadyExistsError();
    }
    transaction.set(bundleRef, {
      ...bundle,
      enrolledAt: serverTimestamp(),
    });
  });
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
