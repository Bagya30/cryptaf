declare var require: (id: string) => any;

import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getFirebaseServices } from '../config/firebase';
import {
  CryptoService,
  GCMEnvelope,
  base64ToBytes,
  bytesToBase64,
} from './cryptoService';
import { CryptafCategory } from '../theme/cryptafTheme';

export interface StorageUploadResult {
  downloadUrl: string;
  publicId: string;
}

export interface StorageAdapter {
  uploadEncryptedBytes(
    fileId: string,
    encryptedBytes: Uint8Array,
    fileName: string
  ): Promise<StorageUploadResult>;
  downloadEncryptedBytes(downloadUrl: string): Promise<Uint8Array>;
  deleteOrphanedBlob?(publicId: string): Promise<void>;
}

/**
 * Isolated persistent local storage adapter for Expo Go / Emulator testing.
 * Uses modern Expo SDK 58 File/Directory/Paths APIs when running in Expo Go,
 * and falls back to in-memory storage in Node unit tests.
 * Never uploads real files or connects to production Cloudinary.
 */
export class PersistentExpoFileStorageAdapter implements StorageAdapter {
  private memoryFallback = new Map<string, Uint8Array>();

  private getFileSystem(): any {
    try {
      const mod = require('expo-file-system');
      if (mod?.File && mod?.Directory && mod?.Paths?.document) {
        return mod;
      }
      return null;
    } catch {
      return null;
    }
  }

  private sanitizeId(raw: string): string {
    return raw.replace(/[^a-zA-Z0-9._-]/g, '_');
  }

  async uploadEncryptedBytes(
    fileId: string,
    encryptedBytes: Uint8Array,
    fileName: string
  ): Promise<StorageUploadResult> {
    const safeName = this.sanitizeId(`${fileId}_${fileName}`);
    const fs = this.getFileSystem();
    if (fs) {
      const dir = new fs.Directory(fs.Paths.document, 'cryptaf_vault_blobs');
      if (!dir.exists) {
        dir.create({ intermediates: true, idempotent: true });
      }
      const outFile = new fs.File(dir, `${safeName}.enc`);
      outFile.write(encryptedBytes);
      return { downloadUrl: outFile.uri, publicId: safeName };
    }
    const downloadUrl = `synthetic://vault/${safeName}`;
    this.memoryFallback.set(downloadUrl, new Uint8Array(encryptedBytes));
    return { downloadUrl, publicId: safeName };
  }

  async downloadEncryptedBytes(downloadUrl: string): Promise<Uint8Array> {
    if (downloadUrl.startsWith('file://') || downloadUrl.startsWith('content://')) {
      const fs = this.getFileSystem();
      if (!fs) {
        throw new Error('expo-file-system File API unavailable to read persisted blob.');
      }
      const inFile = new fs.File(downloadUrl);
      const bytes = await inFile.bytes();
      return new Uint8Array(bytes);
    }
    const data = this.memoryFallback.get(downloadUrl);
    if (!data) {
      throw new Error(`Persisted blob not found: ${downloadUrl}`);
    }
    return new Uint8Array(data);
  }

  async deleteOrphanedBlob(publicId: string): Promise<void> {
    const fs = this.getFileSystem();
    if (fs) {
      const dir = new fs.Directory(fs.Paths.document, 'cryptaf_vault_blobs');
      const target = new fs.File(dir, `${publicId}.enc`);
      if (target.exists) {
        target.delete();
      }
      return;
    }
    this.memoryFallback.delete(`synthetic://vault/${publicId}`);
  }
}

export class SyntheticMemoryStorageAdapter extends PersistentExpoFileStorageAdapter {}

export const sharedSyntheticStorage = new PersistentExpoFileStorageAdapter();

export interface VaultFileRecord {
  id: string;
  fileName: string;
  fileType: string;
  category: CryptafCategory | string;
  sizeBytes: number;
  downloadUrl: string;
  publicId?: string;
  isEncrypted: boolean;
  encryptionVersion?: number;
  iv?: string;
  salt?: string;
  ownerWrappedDEK?: string;
  ownerWrapIv?: string;
  nomineeWrappedDEK?: string;
  nomineeWrapIv?: string;
  nomineeSalt?: string;
  isInheritable: boolean;
  deleted?: boolean;
}

export interface BatchUploadItem {
  localId: string;
  fileName: string;
  fileType: string;
  bytes: Uint8Array;
}

export interface BatchUploadOutcome {
  succeededIds: string[];
  definiteFailedIds: string[];
  uncertainIds: string[];
}

const crypto = new CryptoService();

export async function prepareAndUploadEncryptedFile(params: {
  uid: string;
  item: BatchUploadItem;
  category: CryptafCategory;
  ownerRootDEKBase64: string;
  isInheritable: boolean;
  nomineeOfflineKey?: string;
  storage: StorageAdapter;
  writeRecord?: (record: Omit<VaultFileRecord, 'id'>) => Promise<string>;
}): Promise<string> {
  const {
    uid,
    item,
    category,
    ownerRootDEKBase64,
    isInheritable,
    nomineeOfflineKey,
    storage,
    writeRecord,
  } = params;

  if (!ownerRootDEKBase64) {
    throw new Error('Vault key must be unlocked before uploading encrypted files.');
  }
  if (isInheritable && (!nomineeOfflineKey || nomineeOfflineKey.trim().length < 8)) {
    throw new Error(
      'Inheritable files require a valid Nominee Offline Access Key.'
    );
  }

  // 1. Unique per-file 256-bit DEK and 12-byte AES-GCM nonce
  const fileDEK = crypto.generateDEK();
  const fileDEKBytes = base64ToBytes(fileDEK);
  const fileEnv = crypto.encryptFileGCM(item.bytes, fileDEK);

  // 2. Wrap DEK for owner using ownerRootDEK
  const ownerWrapEnv = crypto.encryptFileGCM(fileDEKBytes, ownerRootDEKBase64);

  // 3. Optionally wrap DEK for nominee using PBKDF2 v2 + AES-GCM
  let nomineeWrappedDEK: string | undefined;
  let nomineeWrapIv: string | undefined;
  let nomineeSalt: string | undefined;
  if (isInheritable && nomineeOfflineKey) {
    nomineeSalt = crypto.generateSalt();
    const nomineeKEK = await crypto.deriveKeyV2(nomineeOfflineKey, nomineeSalt);
    const nomWrapEnv = crypto.encryptFileGCM(
      fileDEKBytes,
      nomineeKEK,
      undefined,
      nomineeSalt
    );
    nomineeWrappedDEK = bytesToBase64(nomWrapEnv.ciphertext);
    nomineeWrapIv = nomWrapEnv.ivBase64;
  }

  // 4. Upload encrypted ciphertext via storage adapter
  const uploaded = await storage.uploadEncryptedBytes(
    item.localId,
    fileEnv.ciphertext,
    item.fileName
  );

  // 5. Commit Firestore metadata (distinguish definite rejection vs uncertain timeout)
  const recordPayload: Omit<VaultFileRecord, 'id'> = {
    fileName: item.fileName,
    fileType: item.fileType,
    category,
    sizeBytes: item.bytes.length,
    downloadUrl: uploaded.downloadUrl,
    publicId: uploaded.publicId,
    isEncrypted: true,
    encryptionVersion: 2,
    iv: fileEnv.ivBase64,
    ownerWrappedDEK: bytesToBase64(ownerWrapEnv.ciphertext),
    ownerWrapIv: ownerWrapEnv.ivBase64,
    ...(isInheritable
      ? {
          nomineeWrappedDEK,
          nomineeWrapIv,
          nomineeSalt,
        }
      : {}),
    isInheritable,
    deleted: false,
  };

  try {
    if (writeRecord) {
      return await writeRecord(recordPayload);
    }
    const { db } = getFirebaseServices();
    if (!db) {
      throw new Error('Firestore is unavailable.');
    }
    const ref = await addDoc(collection(db, 'users', uid, 'files'), {
      ...recordPayload,
      uploadedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err: any) {
    const code = String(err?.code || '');
    const isDefiniteRejection =
      code === 'permission-denied' || code === 'invalid-argument';
    if (isDefiniteRejection && storage.deleteOrphanedBlob) {
      await storage.deleteOrphanedBlob(uploaded.publicId);
    }
    const tagged = new Error(err?.message || 'Firestore record write failed.');
    (tagged as any).isUncertain = !isDefiniteRejection;
    throw tagged;
  }
}

export async function executeBatchEncryptedUpload(params: {
  uid: string;
  items: BatchUploadItem[];
  alreadySucceededIds: Set<string>;
  category: CryptafCategory;
  ownerRootDEKBase64: string;
  isInheritable: boolean;
  nomineeOfflineKey?: string;
  storage: StorageAdapter;
  writeRecord?: (record: Omit<VaultFileRecord, 'id'>) => Promise<string>;
}): Promise<BatchUploadOutcome> {
  const succeededIds: string[] = [];
  const definiteFailedIds: string[] = [];
  const uncertainIds: string[] = [];

  for (const item of params.items) {
    if (params.alreadySucceededIds.has(item.localId)) {
      succeededIds.push(item.localId);
      continue;
    }
    try {
      await prepareAndUploadEncryptedFile({
        uid: params.uid,
        item,
        category: params.category,
        ownerRootDEKBase64: params.ownerRootDEKBase64,
        isInheritable: params.isInheritable,
        nomineeOfflineKey: params.nomineeOfflineKey,
        storage: params.storage,
        writeRecord: params.writeRecord,
      });
      succeededIds.push(item.localId);
    } catch (err: any) {
      if (err?.isUncertain) {
        uncertainIds.push(item.localId);
      } else {
        definiteFailedIds.push(item.localId);
      }
    }
  }

  return { succeededIds, definiteFailedIds, uncertainIds };
}

export async function decryptVaultFileForOwner(params: {
  record: VaultFileRecord;
  ownerRootDEKBase64: string;
  storage: StorageAdapter;
}): Promise<Uint8Array> {
  const { record, ownerRootDEKBase64, storage } = params;
  const encryptedBytes = await storage.downloadEncryptedBytes(record.downloadUrl);

  if (!record.isEncrypted) {
    return encryptedBytes;
  }

  // AES-256-GCM v2 path (fail-closed, never fall back to CBC on auth failure)
  // Supports both Expo split fields (ownerWrappedDEK + ownerWrapIv) and Flutter JSON GCMEnvelope
  if (
    record.encryptionVersion === 2 ||
    (record.ownerWrappedDEK && (record.ownerWrapIv || record.ownerWrappedDEK.startsWith('{')))
  ) {
    if (!record.ownerWrappedDEK || !record.iv) {
      throw new Error('Malformed v2 GCM encryption metadata.');
    }
    let wrappedCipher = record.ownerWrappedDEK;
    let wrapIv = record.ownerWrapIv || '';
    if (wrappedCipher.startsWith('{')) {
      const parsed = JSON.parse(wrappedCipher);
      wrappedCipher = parsed.ciphertext;
      wrapIv = parsed.iv;
    }
    if (!wrapIv) {
      throw new Error('Missing ownerWrapIv for v2 GCM decryption.');
    }
    const dekBytes = crypto.decryptFileGCM(
      base64ToBytes(wrappedCipher),
      ownerRootDEKBase64,
      wrapIv
    );
    return crypto.decryptFileGCM(
      encryptedBytes,
      bytesToBase64(dekBytes),
      record.iv
    );
  }

  // Legacy AES-256-CBC path
  if (!record.iv) {
    throw new Error('Missing legacy CBC IV.');
  }
  return crypto.decryptFile(encryptedBytes, ownerRootDEKBase64, record.iv);
}

type NomineeEncryptedRecord = Pick<VaultFileRecord,
  'downloadUrl' | 'isInheritable' | 'encryptionVersion' | 'iv' |
  'salt' | 'nomineeSalt' | 'nomineeWrapIv' | 'deleted'> & {
  encrypted?: boolean;
  isEncrypted?: boolean;
  nomineeWrappedDEK?: string | { ciphertext: string; iv: string; salt?: string; v?: number };
};

export async function decryptVaultFileForNominee(params: {
  record: NomineeEncryptedRecord;
  nomineeOfflineKey: string;
  storage: StorageAdapter;
}): Promise<Uint8Array> {
  const { record, nomineeOfflineKey, storage } = params;
  const wrapper = record.nomineeWrappedDEK;
  if (!record.isInheritable || record.deleted === true || !record.iv || !wrapper) {
    throw new Error('File is unavailable for nominee decryption.');
  }

  let wrappedCipher: string;
  let wrapIv: string;
  let nomineeKEK: string;
  let legacy = false;
  if (record.encryptionVersion === 2 && record.isEncrypted === true &&
      typeof wrapper === 'string' && record.nomineeSalt && record.nomineeWrapIv) {
    wrappedCipher = wrapper;
    wrapIv = record.nomineeWrapIv;
    nomineeKEK = await crypto.deriveKeyV2(nomineeOfflineKey, record.nomineeSalt);
  } else if ((record.encryptionVersion === undefined || record.encryptionVersion === 1) &&
      record.encrypted === true && typeof wrapper === 'object' &&
      (wrapper.v === undefined || wrapper.v === 1) && record.salt &&
      (wrapper.salt === undefined || wrapper.salt === record.salt) &&
      typeof wrapper.ciphertext === 'string' && typeof wrapper.iv === 'string') {
    legacy = true;
    wrappedCipher = wrapper.ciphertext;
    wrapIv = wrapper.iv;
    nomineeKEK = crypto.deriveKey(nomineeOfflineKey, record.salt);
  } else {
    throw new Error('Unsupported nominee encryption metadata.');
  }

  const envelope = base64ToBytes(wrappedCipher);
  if (envelope.length < 16 || base64ToBytes(wrapIv).length !== 12 ||
      base64ToBytes(record.iv).length !== 12) {
    throw new Error('Malformed nominee encryption metadata.');
  }
  const opened = crypto.decryptFileGCM(envelope, nomineeKEK, wrapIv);
  // Flutter v1 wrapped the UTF-8 base64 string. Expo v2 wraps the raw 32 bytes.
  const dek = legacy ? base64ToBytes(new TextDecoder('utf-8', { fatal: true }).decode(opened)) : opened;
  if (dek.length !== 32) throw new Error('Invalid file key.');
  const ciphertext = await storage.downloadEncryptedBytes(record.downloadUrl);
  return crypto.decryptFileGCM(ciphertext, bytesToBase64(dek), record.iv);
}

export async function fetchUserVaultFiles(
  uid: string,
  includeDeleted: boolean = false
): Promise<VaultFileRecord[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const q = query(
    collection(db, 'users', uid, 'files'),
    where('deleted', '==', includeDeleted)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<VaultFileRecord, 'id'>),
  }));
}

export async function softDeleteVaultFile(
  uid: string,
  fileId: string,
  deleted: boolean
): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  await updateDoc(doc(db, 'users', uid, 'files', fileId), { deleted });
}

export async function permanentlyDeleteVaultFile(
  uid: string,
  fileId: string
): Promise<void> {
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  await deleteDoc(doc(db, 'users', uid, 'files', fileId));
}
