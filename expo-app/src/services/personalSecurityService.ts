import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  serverTimestamp,
  setDoc,
  runTransaction,
  Timestamp,
} from 'firebase/firestore';
import {
  activityTime,
  dateOnly,
  expiryDay,
  firstText,
  normalizeWillOperations,
  plainWill,
  readWillDelta,
  selectWill,
  WillContent,
  WillOperation,
  WillRevision,
  willRecordRevision,
} from './personalRecordSchema';
import { getFirebaseServices } from '../config/firebase';
import {
  CryptoService,
  GCMEnvelope,
  GCMEnvelopeMap,
} from './cryptoService';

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
  if (!envelope || envelope.v !== 2 || !envelope.ciphertext || !envelope.iv) {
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
  encryptedPassword?: GCMEnvelopeMap | string;
  createdAt?: Timestamp;
  cryptoVersion?: number;
}

export async function fetchPasswords(uid: string): Promise<PasswordEntry[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'passwords'));
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      ...data,
      id: d.id,
      title: firstText(data.website, data.title, data.url) || 'Unknown',
      username: firstText(data.username),
    };
  });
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
    schemaVersion: 2,
    website: params.title.trim(),
    username: params.username.trim(),
    ...(params.url?.trim() ? { url: params.url.trim() } : {}),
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
export interface LoadedDigitalWill {
  content: WillContent;
  revision: WillRevision;
}

export async function fetchDigitalWill(
  uid: string,
  rootDEKBase64: string
): Promise<LoadedDigitalWill> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const canonicalRef = doc(db, 'users', uid, 'digital_will', 'user_will');
  const legacyRef = doc(db, 'users', uid, 'digital_will', 'main');
  const [canonical, legacy] = await Promise.all([
    getDocFromServer(canonicalRef),
    getDocFromServer(legacyRef),
  ]);
  if (canonical.metadata.hasPendingWrites || legacy.metadata.hasPendingWrites) {
    throw new Error('Wait for the stored will to finish syncing before editing.');
  }
  const primary = canonical.data();
  const previous = legacy.data();
  const revision = {
    canonical: willRecordRevision(primary),
    legacy: willRecordRevision(previous),
  };
  const content = selectWill(
    primary && readWillDelta(decryptFieldV2(primary.encryptedContent, rootDEKBase64)),
    previous && plainWill(decryptFieldV2(previous.encryptedContent, rootDEKBase64)),
    revision,
    primary?.legacyMainRevision,
  );
  return { content, revision };
}

export async function saveDigitalWill(
  uid: string,
  rootDEKBase64: string,
  content: string | WillOperation[],
  loaded: LoadedDigitalWill
): Promise<LoadedDigitalWill> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const canonicalRef = doc(db, 'users', uid, 'digital_will', 'user_will');
  const legacyRef = doc(db, 'users', uid, 'digital_will', 'main');
  const next = typeof content === 'string'
    ? plainWill(content)
    : normalizeWillOperations(content);
  const record = {
    encryptedContent: encryptFieldV2(JSON.stringify(next.operations), rootDEKBase64),
    cryptoVersion: 2,
    schemaVersion: 2,
    contentFormat: 'quill-delta-v1',
    legacyMainRevision: loaded.revision.legacy,
    updatedAt: serverTimestamp(),
  };
  await runTransaction(db, async (transaction) => {
    const canonical = await transaction.get(canonicalRef);
    const legacy = await transaction.get(legacyRef);
    if (willRecordRevision(canonical.data()) !== loaded.revision.canonical ||
        willRecordRevision(legacy.data()) !== loaded.revision.legacy) {
      throw new Error('The stored will changed. Reload it before saving.');
    }
    if (canonical.exists()) transaction.update(canonicalRef, record);
    else transaction.set(canonicalRef, record);
  });
  return { content: next, revision: { canonical: willRecordRevision(record), legacy: loaded.revision.legacy } };
}

// --- Setup Progress (shared with Flutter users/{uid}/publicMeta/info.setupProgress) ---
export interface SetupProgressMap {
  uploadFirstFile: boolean;
  addNominee: boolean;
  enable2FA: boolean;
  setVaultPin: boolean;
  writeSecureNote: boolean;
}

export async function fetchAndSyncSetupProgress(
  uid: string,
  pinConfigured: boolean
): Promise<SetupProgressMap> {
  const { db } = getFirebaseServices();
  if (!db) {
    return {
      uploadFirstFile: false,
      addNominee: false,
      enable2FA: false,
      setVaultPin: pinConfigured,
      writeSecureNote: false,
    };
  }

  const infoRef = doc(db, 'users', uid, 'publicMeta', 'info');
  const userRef = doc(db, 'users', uid);

  const [infoSnap, userSnap, filesSnap, nomineesSnap, notesSnap] = await Promise.all([
    getDoc(infoRef),
    getDoc(userRef),
    getDocs(collection(db, 'users', uid, 'files')),
    getDocs(collection(db, 'users', uid, 'nominees')),
    getDocs(collection(db, 'users', uid, 'notes')),
  ]);

  const stored = (infoSnap.data()?.setupProgress ?? {}) as Partial<SetupProgressMap>;
  const twoFactorEnabled = userSnap.data()?.twoFactorEnabled === true;

  const progress: SetupProgressMap = {
    uploadFirstFile: stored.uploadFirstFile === true || !filesSnap.empty,
    addNominee: stored.addNominee === true || !nomineesSnap.empty,
    enable2FA: stored.enable2FA === true || twoFactorEnabled,
    setVaultPin: stored.setVaultPin === true || pinConfigured,
    writeSecureNote: stored.writeSecureNote === true || !notesSnap.empty,
  };

  if (
    stored.uploadFirstFile !== progress.uploadFirstFile ||
    stored.addNominee !== progress.addNominee ||
    stored.enable2FA !== progress.enable2FA ||
    stored.setVaultPin !== progress.setVaultPin ||
    stored.writeSecureNote !== progress.writeSecureNote
  ) {
    await setDoc(infoRef, { setupProgress: progress }, { merge: true }).catch(() => {});
  }

  return progress;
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
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      ...data,
      id: d.id,
      docName: firstText(data.title, data.docName) || 'Document',
      category: firstText(data.type, data.category) || 'Other',
      expiryDateIso: expiryDay(data) ?? '',
    };
  }).sort((a, b) => (a.expiryDateIso || '\uffff').localeCompare(b.expiryDateIso || '\uffff'));
}

export async function addExpiryDoc(
  uid: string,
  params: Omit<ExpiryDocEntry, 'id'>
): Promise<string> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const expiryDateIso = dateOnly(params.expiryDateIso);
  if (!expiryDateIso) throw new Error('Enter a valid expiry date (YYYY-MM-DD).');
  const ref = await addDoc(collection(db, 'users', uid, 'expiry_docs'), {
    schemaVersion: 2,
    title: params.docName,
    type: params.category,
    expiryDate: Timestamp.fromDate(new Date(expiryDateIso + 'T00:00:00.000Z')),
    expiryDateIso,
    alertSent: false,
    ...(params.notes !== undefined ? { notes: params.notes } : {}),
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
    schemaVersion: 2,
    type: action,
    details,
    timestamp: serverTimestamp(),
  });
}

export async function fetchActivityLogs(
  uid: string
): Promise<ActivityLogEntry[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'activity_logs'));
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      action: firstText(data.type, data.action) || 'unknown',
      details: firstText(data.details),
      timestampIso: activityTime(data),
    };
  }).sort((a, b) => (b.timestampIso ?? '').localeCompare(a.timestampIso ?? ''));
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
