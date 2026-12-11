import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { getFirebaseServices } from '../config/firebase';
import {
  CryptoService,
  GCMEnvelope,
  GCMEnvelopeMap,
  base64ToBytes,
  bytesToBase64,
} from './cryptoService';
import {
  UserKeyBundle,
  rewrapRootDEKForPasswordChange,
} from './userKeyMigrationService';

const crypto = new CryptoService();
const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder('utf-8', { fatal: true });

export function encryptFieldV2(
  plaintext: string,
  rootDEKBase64: string
): GCMEnvelopeMap {
  if (!rootDEKBase64) {
    throw new Error('Vault Root Key must be unlocked.');
  }
  const env = crypto.encryptFileGCM(utf8Enc.encode(plaintext), rootDEKBase64);
  return { ...env.toMap(), v: 2 };
}

export function decryptFieldV2(
  envelope: GCMEnvelopeMap | undefined | null,
  rootDEKBase64: string
): string {
  if (!rootDEKBase64) {
    throw new Error('Vault Root Key must be unlocked.');
  }
  if (!envelope || !envelope.ciphertext || !envelope.iv) {
    throw new Error('Malformed v2 encrypted field.');
  }
  const parsed = GCMEnvelope.fromMap(envelope);
  const plain = crypto.decryptFileGCM(
    parsed.ciphertext,
    rootDEKBase64,
    parsed.ivBase64
  );
  return utf8Dec.decode(plain);
}

// --- Vault Health (exact SecurityScoreHelper parity) ---
export function calculateSecurityScore(params: {
  has2FA: boolean;
  hasEmergencyProtocol: boolean;
  nomineeCount: number;
  fileCount: number;
}): number {
  let score = 50;
  if (params.has2FA) score += 20;
  if (params.hasEmergencyProtocol) score += 10;
  if (params.nomineeCount > 0) score += 15;
  if (params.fileCount > 0) score += 5;
  return Math.max(0, Math.min(100, score));
}

export function getSecurityRecommendations(params: {
  has2FA: boolean;
  hasEmergencyProtocol: boolean;
  nomineeCount: number;
  fileCount: number;
}): string[] {
  const recs: string[] = [];
  if (!params.has2FA) {
    recs.push('Enable Two-Factor Authentication in Security Settings.');
  }
  if (!params.hasEmergencyProtocol) {
    recs.push("Enable Dead Man's Switch (Emergency Protocol).");
  }
  if (params.nomineeCount === 0) {
    recs.push('Add at least one Trusted Nominee for inheritance.');
  }
  if (params.fileCount === 0) {
    recs.push('Upload your first secure document.');
  }
  if (recs.length === 0) {
    recs.push('Your vault is fully optimized and secure!');
  }
  return recs;
}

// --- Password Manager ---
export interface PasswordEntry {
  id: string;
  title: string;
  username: string;
  url?: string;
  encryptedPassword?: GCMEnvelopeMap;
  cryptoVersion?: number;
}

export async function fetchPasswords(uid: string): Promise<PasswordEntry[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'passwords'));
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<PasswordEntry, 'id'>),
  }));
}

export async function addPasswordEntry(
  uid: string,
  rootDEKBase64: string,
  params: { title: string; username: string; password: string; url?: string }
): Promise<string> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const encryptedPassword = encryptFieldV2(params.password, rootDEKBase64);
  const ref = await addDoc(collection(db, 'users', uid, 'passwords'), {
    title: params.title.trim(),
    username: params.username.trim(),
    url: params.url?.trim() || '',
    encryptedPassword,
    cryptoVersion: 2,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function deletePasswordEntry(
  uid: string,
  id: string
): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  await deleteDoc(doc(db, 'users', uid, 'passwords', id));
}

// --- Secure Notes ---
export interface SecureNoteEntry {
  id: string;
  encryptedTitle?: GCMEnvelopeMap;
  encryptedContent?: GCMEnvelopeMap;
  cryptoVersion?: number;
}

export async function fetchSecureNotes(uid: string): Promise<SecureNoteEntry[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'notes'));
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<SecureNoteEntry, 'id'>),
  }));
}

export async function addSecureNote(
  uid: string,
  rootDEKBase64: string,
  params: { title: string; content: string }
): Promise<string> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const ref = await addDoc(collection(db, 'users', uid, 'notes'), {
    encryptedTitle: encryptFieldV2(params.title.trim(), rootDEKBase64),
    encryptedContent: encryptFieldV2(params.content, rootDEKBase64),
    cryptoVersion: 2,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function deleteSecureNote(uid: string, id: string): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  await deleteDoc(doc(db, 'users', uid, 'notes', id));
}

// --- Digital Will ---
export async function fetchDigitalWill(
  uid: string,
  rootDEKBase64: string
): Promise<string> {
  const { db } = getFirebaseServices();
  if (!db) return '';
  const snap = await getDoc(doc(db, 'users', uid, 'digital_will', 'main'));
  if (!snap.exists()) return '';
  const data = snap.data();
  if (data?.encryptedContent) {
    return decryptFieldV2(data.encryptedContent, rootDEKBase64);
  }
  return '';
}

export async function saveDigitalWill(
  uid: string,
  rootDEKBase64: string,
  content: string
): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  await setDoc(doc(db, 'users', uid, 'digital_will', 'main'), {
    encryptedContent: encryptFieldV2(content, rootDEKBase64),
    cryptoVersion: 2,
    updatedAt: serverTimestamp(),
  });
}

// --- Document Expiry ---
export interface ExpiryDocEntry {
  id: string;
  docName: string;
  category: string;
  expiryDateIso: string;
  notes?: string;
}

export async function fetchExpiryDocs(uid: string): Promise<ExpiryDocEntry[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'expiry_docs'));
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<ExpiryDocEntry, 'id'>),
  }));
}

export async function addExpiryDoc(
  uid: string,
  params: Omit<ExpiryDocEntry, 'id'>
): Promise<string> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const ref = await addDoc(collection(db, 'users', uid, 'expiry_docs'), {
    ...params,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function deleteExpiryDoc(uid: string, id: string): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  await deleteDoc(doc(db, 'users', uid, 'expiry_docs', id));
}

// --- Activity Logs ---
export interface ActivityLogEntry {
  id: string;
  action: string;
  details: string;
  timestampIso?: string;
}

export async function logVaultActivity(
  uid: string,
  action: string,
  details: string
): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) return;
  await addDoc(collection(db, 'users', uid, 'activity_logs'), {
    action,
    details,
    timestampIso: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });
}

export async function fetchActivityLogs(
  uid: string
): Promise<ActivityLogEntry[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'activity_logs'));
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<ActivityLogEntry, 'id'>),
  }));
}

// --- Encrypted Backup & Restore + Password Change Rewrap ---
export interface EncryptedBackupPayload {
  cryptafBackupVersion: 2;
  salt: string;
  envelope: GCMEnvelopeMap;
}

export async function exportEncryptedBackup(
  data: Record<string, unknown>,
  backupPassword: string
): Promise<EncryptedBackupPayload> {
  if (!backupPassword || backupPassword.length < 8) {
    throw new Error('Backup password must be at least 8 characters.');
  }
  const salt = crypto.generateSalt();
  const kek = await crypto.deriveKeyV2(backupPassword, salt);
  const env = crypto.encryptFileGCM(
    utf8Enc.encode(JSON.stringify(data)),
    kek,
    undefined,
    salt
  );
  return {
    cryptafBackupVersion: 2,
    salt,
    envelope: { ...env.toMap(), v: 2 },
  };
}

export async function restoreEncryptedBackup(
  payload: EncryptedBackupPayload,
  backupPassword: string
): Promise<Record<string, unknown>> {
  if (payload?.cryptafBackupVersion !== 2 || !payload.salt || !payload.envelope) {
    throw new Error('Unsupported or malformed backup format.');
  }
  const kek = await crypto.deriveKeyV2(backupPassword, payload.salt);
  const env = GCMEnvelope.fromMap(payload.envelope);
  const plain = crypto.decryptFileGCM(env.ciphertext, kek, env.ivBase64);
  return JSON.parse(utf8Dec.decode(plain));
}

export async function changeVaultRootPassword(params: {
  uid: string;
  currentBundle: UserKeyBundle;
  oldPassword: string;
  newPassword: string;
}): Promise<UserKeyBundle> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  if (params.newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters.');
  }
  const updatedBundle = await rewrapRootDEKForPasswordChange(
    params.currentBundle,
    params.oldPassword,
    params.newPassword
  );
  await setDoc(
    doc(db, 'users', params.uid, 'privateInheritanceKeys', 'rootBundle'),
    {
      ...updatedBundle,
      updatedAt: serverTimestamp(),
    }
  );
  return updatedBundle;
}
