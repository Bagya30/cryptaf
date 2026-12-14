import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  runTransaction,
  deleteField,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getFirebaseServices, IS_PROVIDER_STAGING } from '../config/firebase';
import { decryptVaultFileForNominee, VaultFileRecord } from './vaultService';
import { BrokerStorageAdapter, callVaultBroker, getActiveStorageAdapter } from './cloudinaryService';

export interface NomineeRecord {
  id: string;
  name: string;
  email: string;
  relationship: string;
  uid?: string | null;
  verified?: boolean;
  migratedToCanonical?: boolean;
}

export function hasCanonicalNomineeBinding(nominee: NomineeRecord): boolean {
  // Presentation only. Firestore always checks the request token and deadline.
  return nominee.migratedToCanonical !== true &&
    typeof nominee.email === 'string' && nominee.id === nominee.email.trim().toLowerCase() &&
    typeof nominee.uid === 'string' && nominee.uid.length > 0;
}

export interface EmergencySettingsState {
  emergencyEnabled: boolean;
  emergencyStatus: string;
  emergencyDurationHours: number;
  effectiveDeadline: Date | null;
}

export function parseTimestampDate(raw: any): Date | null {
  if (!raw) return null;
  if (typeof raw.toDate === 'function') {
    const d = raw.toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d : null;
  }
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return raw;
  }
  return null;
}

/**
 * Mirrors Flutter FirestoreService.computeEffectiveDeadline and Firestore Rules
 * effectiveDeadlinePassed(): fails closed on conflicting legacy deadlines or invalid durations.
 */
export function computeEffectiveDeadline(data: Record<string, any> | null | undefined): Date | null {
  if (!data || data.emergencyEnabled !== true) return null;

  const resetRaw = data.emergencyResetAt ?? null;
  const legacyRaw = data.emergencyDeadline ?? null;

  // Fail closed if conflicting legacy and new deadline fields coexist
  if (resetRaw != null && legacyRaw != null) {
    return null;
  }

  if (resetRaw != null) {
    const resetDate = parseTimestampDate(resetRaw);
    const hours = data.emergencyDurationHours;
    if (!resetDate || !Number.isInteger(hours) || hours <= 0 || hours > 87600) {
      return null;
    }
    return new Date(resetDate.getTime() + hours * 3600 * 1000);
  }

  if (legacyRaw != null) {
    return parseTimestampDate(legacyRaw);
  }

  return null;
}

export function evaluateNomineeEligibility(params: {
  emailVerified: boolean;
  nomineeUid: string;
  nomineeDoc: Record<string, any> | null;
  publicMetaInfo: Record<string, any> | null;
  nowMs?: number;
}): { allowed: boolean; reason?: string } {
  const { emailVerified, nomineeUid, nomineeDoc, publicMetaInfo } = params;
  const nowMs = params.nowMs ?? Date.now();

  if (!emailVerified) {
    return { allowed: false, reason: 'Verified email is required for nominee access.' };
  }
  if (!nomineeDoc || nomineeDoc.migratedToCanonical === true) {
    return { allowed: false, reason: 'Nominee record not found or revoked/migrated.' };
  }
  if (nomineeDoc.uid != null && nomineeDoc.uid !== nomineeUid) {
    return { allowed: false, reason: 'Nominee record is bound to another UID.' };
  }
  if (!publicMetaInfo || publicMetaInfo.emergencyEnabled !== true) {
    return { allowed: false, reason: "Dead Man's Switch is not enabled." };
  }
  const deadline = computeEffectiveDeadline(publicMetaInfo);
  if (!deadline) {
    return { allowed: false, reason: 'Invalid or conflicting emergency deadline state.' };
  }
  if (nowMs < deadline.getTime()) {
    return {
      allowed: false,
      reason: `Emergency deadline has not expired yet (${deadline.toISOString()}).`,
    };
  }
  return { allowed: true };
}

export async function fetchNominees(uid: string): Promise<NomineeRecord[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'nominees'));
  return snap.docs
    .map((d) => ({
      id: d.id,
      ...(d.data() as Omit<NomineeRecord, 'id'>),
    }))
    .filter((n) => n.migratedToCanonical !== true);
}

export async function addNominee(
  uid: string,
  params: { name: string; email: string; relationship: string }
): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const normalizedEmail = params.email.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    throw new Error('Valid nominee email is required.');
  }
  const { auth } = getFirebaseServices();
  if (auth?.currentUser?.uid !== uid) throw new Error('Sign in to add a nominee.');
  const ref = doc(db, 'users', uid, 'nominees', normalizedEmail);
  await runTransaction(db, async (transaction) => {
    if ((await transaction.get(ref)).exists()) throw new Error('This nominee already exists.');
    if (auth.currentUser?.uid !== uid) throw new Error('The account changed.');
    transaction.set(ref, {
      name: params.name.trim(),
      email: normalizedEmail,
      relationship: params.relationship.trim() || 'Trusted Contact',
      uid: null,
      verified: false,
      addedAt: serverTimestamp(),
    });
  });
}

export async function removeNominee(uid: string, nomineeId: string): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  await deleteDoc(doc(db, 'users', uid, 'nominees', nomineeId));
}

export async function fetchEmergencySettings(
  uid: string
): Promise<EmergencySettingsState> {
  const { db } = getFirebaseServices();
  if (!db) {
    return {
      emergencyEnabled: false,
      emergencyStatus: 'disabled',
      emergencyDurationHours: 72,
      effectiveDeadline: null,
    };
  }
  const snap = await getDoc(doc(db, 'users', uid, 'publicMeta', 'info'));
  if (!snap.exists()) {
    return {
      emergencyEnabled: false,
      emergencyStatus: 'disabled',
      emergencyDurationHours: 72,
      effectiveDeadline: null,
    };
  }
  const data = snap.data();
  return {
    emergencyEnabled: data?.emergencyEnabled === true,
    emergencyStatus: String(data?.emergencyStatus || 'disabled'),
    emergencyDurationHours: Number(data?.emergencyDurationHours) || 72,
    effectiveDeadline: computeEffectiveDeadline(data),
  };
}

export async function enableOrResetEmergencySwitch(
  uid: string,
  durationHours: number
): Promise<void> {
  const { db, auth } = getFirebaseServices();
  if (!db || auth?.currentUser?.uid !== uid) throw new Error('Sign in to check in.');
  if (!Number.isInteger(durationHours) || durationHours <= 0 || durationHours > 87600) {
    throw new Error('Duration must be an integer between 1 and 87600 hours.');
  }
  const ref = doc(db, 'users', uid, 'publicMeta', 'info');
  await runTransaction(db, async (transaction) => {
    const current = (await transaction.get(ref)).data();
    if (auth.currentUser?.uid !== uid) throw new Error('The account changed.');
    transaction.set(ref, {
      emergencySchemaVersion: 2,
      emergencyAction: current?.emergencyEnabled === true ? 'checkIn' : 'arm',
      emergencyActionAt: serverTimestamp(),
      emergencyEnabled: true,
      emergencyStatus: 'active',
      emergencyResetAt: serverTimestamp(),
      emergencyDeadline: deleteField(),
      emergencyDurationHours: durationHours,
    }, { merge: true });
  });
}

export async function disableEmergencySwitch(
  uid: string,
  durationHours?: number
): Promise<void> {
  const { db, auth } = getFirebaseServices();
  if (!db || auth?.currentUser?.uid !== uid) throw new Error('Sign in to disarm.');
  if (durationHours !== undefined &&
      (!Number.isInteger(durationHours) || durationHours <= 0 || durationHours > 87600)) {
    throw new Error('Duration must be an integer between 1 and 87600 hours.');
  }
  await setDoc(doc(db, 'users', uid, 'publicMeta', 'info'), {
    emergencySchemaVersion: 2,
    emergencyAction: 'disarm',
    emergencyActionAt: serverTimestamp(),
    emergencyEnabled: false,
    emergencyStatus: 'disabled',
    emergencyResetAt: deleteField(),
    emergencyDeadline: deleteField(),
    ...(durationHours !== undefined ? { emergencyDurationHours: durationHours } : {}),
  }, { merge: true });
}

export async function loadNomineePortalFiles(params: {
  ownerUid: string;
  nomineeUid: string;
  nomineeEmail: string;
  emailVerified: boolean;
}): Promise<VaultFileRecord[]> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');

  const normalizedEmail = params.nomineeEmail.trim().toLowerCase();
  const nomRef = doc(db, 'users', params.ownerUid, 'nominees', normalizedEmail);
  const nomSnap = await getDoc(nomRef);
  const nomData = nomSnap.exists() ? nomSnap.data() : null;

  if (nomData && nomData.uid == null && params.emailVerified) {
    await updateDoc(nomRef, { uid: params.nomineeUid });
    nomData.uid = params.nomineeUid;
  }

  const infoSnap = await getDoc(
    doc(db, 'users', params.ownerUid, 'publicMeta', 'info')
  );
  const infoData = infoSnap.exists() ? infoSnap.data() : null;

  const check = evaluateNomineeEligibility({
    emailVerified: params.emailVerified,
    nomineeUid: params.nomineeUid,
    nomineeDoc: nomData,
    publicMetaInfo: infoData,
  });
  if (!check.allowed) {
    throw new Error(check.reason || 'Nominee access denied.');
  }

  if (IS_PROVIDER_STAGING) {
    const files: VaultFileRecord[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 40; page++) {
      const result = await callVaultBroker(params.nomineeUid, {
        action: 'nominee-list', ownerUid: params.ownerUid, ...(cursor ? { cursor } : {}),
      });
      if (!Array.isArray(result.files)) throw new Error('Nominee files are unavailable.');
      files.push(...result.files);
      if (result.nextCursor === null) return files;
      if (typeof result.nextCursor !== 'string' || result.nextCursor === cursor) {
        throw new Error('Nominee files are unavailable.');
      }
      cursor = result.nextCursor;
    }
    throw new Error('This vault exceeds the supported nominee listing size.');
  }
  const filesSnap = await getDocs(
    query(
      collection(db, 'users', params.ownerUid, 'files'),
      where('isInheritable', '==', true)
    )
  );
  return filesSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        ...(data as Omit<VaultFileRecord, 'id'>),
        id: d.id,
        fileName: typeof data.fileName === 'string' ? data.fileName :
          typeof data.name === 'string' ? data.name : 'File',
      };
    })
    .filter((f) => f.deleted !== true);
}


export async function openNomineePortalFile(params: {
  ownerUid: string;
  nomineeUid: string;
  fileId: string;
  offlineKey: string;
}): Promise<Uint8Array> {
  const { auth, db } = getFirebaseServices();
  const signedIn = auth?.currentUser;
  if (!db || signedIn?.uid !== params.nomineeUid) {
    throw new Error('Sign in as the authorized nominee.');
  }
  let record: VaultFileRecord;
  if (IS_PROVIDER_STAGING) {
    record = await callVaultBroker(params.nomineeUid, {
      action: 'nominee-file', ownerUid: params.ownerUid, id: params.fileId,
    }) as VaultFileRecord;
  } else {
    const snapshot = await getDocFromServer(doc(db, 'users', params.ownerUid, 'files', params.fileId));
    if (!snapshot.exists()) throw new Error('Nominee file is unavailable.');
    record = snapshot.data() as VaultFileRecord;
  }
  if (auth?.currentUser !== signedIn) throw new Error('Nominee file is unavailable.');
  const storage = getActiveStorageAdapter();
  const plaintext = await decryptVaultFileForNominee({
    record,
    nomineeOfflineKey: params.offlineKey,
    storage: record.downloadUrl.startsWith('cryptaf-asset:') && storage instanceof BrokerStorageAdapter
      ? {
          uploadEncryptedBytes: storage.uploadEncryptedBytes.bind(storage),
          downloadEncryptedBytes: (locator) => storage.downloadEncryptedBytes(locator, params.ownerUid),
        }
      : storage,
  });
  if (auth?.currentUser !== signedIn) {
    plaintext.fill(0);
    throw new Error('Nominee session changed.');
  }
  return plaintext;
}
