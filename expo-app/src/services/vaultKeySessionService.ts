import { getRandomValues } from 'expo-crypto';
import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import { getFirebaseServices } from '../config/firebase';
import { base64ToBytes, CryptoService, GCMEnvelopeMap } from './cryptoService';
import {
  UserKeyBundle,
  createUserKeyBundle,
  rewrapRootDEKForPasswordChange,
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

export class VaultKeyBundleConflictError extends Error {
  constructor() {
    super('The vault key changed on another device. Reload settings and try again.');
    this.name = 'VaultKeyBundleConflictError';
  }
}

export class VaultKeyCutoverPendingError extends Error {
  constructor() {
    super('Vault credential changes require a compatibility update. Existing credentials still work.');
    this.name = 'VaultKeyCutoverPendingError';
  }
}

function permitsCredentialChange(data: Record<string, unknown> | undefined): boolean {
  return data?.schemaVersion === 1 &&
    data.compatibleReaders === true && data.mutateRootCredentials === true;
}

export async function canChangeVaultCredentials(uid: string): Promise<boolean> {
  requireAccount(uid);
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const policy = await getDocFromServer(doc(db, 'users', uid, 'privateInheritanceKeys', 'cutoverPolicy'));
  return !policy.metadata.hasPendingWrites && permitsCredentialChange(policy.data());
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
    envelope.iv.length > 0 &&
    (envelope.salt === undefined || typeof envelope.salt === 'string')
  );
}

function parseKeyBundle(data: Record<string, unknown>): UserKeyBundle | undefined {
  if (
    data.keyVersion !== 2 ||
    typeof data.passwordSalt !== 'string' || !data.passwordSalt ||
    typeof data.recoverySalt !== 'string' || !data.recoverySalt ||
    !isWrappedKey(data.passwordWrappedRootDEK) ||
    !isWrappedKey(data.recoveryWrappedRootDEK)
  ) {
    return undefined;
  }
  return {
    keyVersion: 2,
    passwordSalt: data.passwordSalt,
    recoverySalt: data.recoverySalt,
    passwordWrappedRootDEK: data.passwordWrappedRootDEK,
    recoveryWrappedRootDEK: data.recoveryWrappedRootDEK,
  };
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
  const bundle = parseKeyBundle(snap.data());
  return bundle ? { state: 'ready', bundle } : { state: 'unsupported' };
}

export async function enrollUserKeyBundle(
  uid: string,
  masterPassword: string,
  recoveryPhrase: string,
  savedOffline: boolean
): Promise<{ bundle: UserKeyBundle; rootDEKBase64: string }> {
  requireRecoveryPhraseConfirmation(recoveryPhrase, savedOffline);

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


function requireRecoveryPhraseConfirmation(phrase: string, savedOffline: boolean): void {
  if (!savedOffline) {
    throw new Error('Save the recovery phrase offline before continuing.');
  }
  if (!RECOVERY_PHRASE_PATTERN.test(phrase)) {
    throw new Error('Use the generated recovery phrase.');
  }
}

function sameEnvelope(left: GCMEnvelopeMap, right: GCMEnvelopeMap): boolean {
  return left.v === right.v &&
    left.iv === right.iv &&
    left.salt === right.salt &&
    left.ciphertext === right.ciphertext;
}

function sameBundle(left: UserKeyBundle, right: UserKeyBundle): boolean {
  return left.keyVersion === right.keyVersion &&
    left.passwordSalt === right.passwordSalt &&
    left.recoverySalt === right.recoverySalt &&
    sameEnvelope(left.passwordWrappedRootDEK, right.passwordWrappedRootDEK) &&
    sameEnvelope(left.recoveryWrappedRootDEK, right.recoveryWrappedRootDEK);
}

function requireAccount(uid: string): void {
  if (getFirebaseServices().auth?.currentUser?.uid !== uid) {
    throw new Error('The signed-in account changed.');
  }
}

// Older clients used full-document replacement. Updated clients change just one
// wrapper and compare both against the previously observed, server-read bundle.
async function commitVaultKeyUpdate(
  uid: string,
  expected: UserKeyBundle,
  patch: Pick<UserKeyBundle, 'passwordSalt' | 'passwordWrappedRootDEK'>
    | Pick<UserKeyBundle, 'recoverySalt' | 'recoveryWrappedRootDEK'>
): Promise<UserKeyBundle> {
  requireAccount(uid);
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');

  const bundleRef = doc(db, 'users', uid, 'privateInheritanceKeys', ROOT_BUNDLE_DOC);
  const policyRef = doc(db, 'users', uid, 'privateInheritanceKeys', 'cutoverPolicy');
  return runTransaction(db, async (transaction) => {
    requireAccount(uid);
    const policy = await transaction.get(policyRef);
    if (!permitsCredentialChange(policy.data())) throw new VaultKeyCutoverPendingError();
    const snapshot = await transaction.get(bundleRef);
    requireAccount(uid);
    const fresh = snapshot.exists() ? parseKeyBundle(snapshot.data()) : undefined;
    if (!fresh || !sameBundle(fresh, expected)) {
      throw new VaultKeyBundleConflictError();
    }
    transaction.update(bundleRef, patch);
    return { ...fresh, ...patch };
  });
}

export async function rotateVaultRecoveryPhrase(params: {
  uid: string;
  expectedBundle: UserKeyBundle;
  masterPassword: string;
  newRecoveryPhrase: string;
  savedOffline: boolean;
}): Promise<UserKeyBundle> {
  const { uid, expectedBundle, masterPassword, newRecoveryPhrase, savedOffline } = params;
  requireAccount(uid);
  requireRecoveryPhraseConfirmation(newRecoveryPhrase, savedOffline);
  const rootDEK = await unwrapRootDEKWithPassword(expectedBundle, masterPassword);
  const rootBytes = base64ToBytes(rootDEK);
  if (rootBytes.length !== 32) throw new Error('Unsupported vault key.');

  const recoverySalt = crypto.generateSalt();
  const recoveryKEK = await crypto.deriveKeyV2(newRecoveryPhrase, recoverySalt);
  const envelope = crypto.encryptFileGCM(rootBytes, recoveryKEK, undefined, recoverySalt);
  const patch = { recoverySalt, recoveryWrappedRootDEK: { ...envelope.toMap(), v: 2 } };
  const verified = await unwrapRootDEKWithRecovery({ ...expectedBundle, ...patch }, newRecoveryPhrase);
  if (verified !== rootDEK) throw new Error('Could not verify the recovery phrase.');
  return commitVaultKeyUpdate(uid, expectedBundle, patch);
}

export async function changeVaultRootPassword(params: {
  uid: string;
  currentBundle: UserKeyBundle;
  oldPassword: string;
  newPassword: string;
}): Promise<UserKeyBundle> {
  const { uid, currentBundle, oldPassword, newPassword } = params;
  requireAccount(uid);
  if (newPassword.trim().length < 8) {
    throw new Error('New password must be at least 8 characters.');
  }
  const { passwordSalt, passwordWrappedRootDEK } = await rewrapRootDEKForPasswordChange(
    currentBundle, oldPassword, newPassword, crypto
  );
  return commitVaultKeyUpdate(uid, currentBundle, { passwordSalt, passwordWrappedRootDEK });
}
