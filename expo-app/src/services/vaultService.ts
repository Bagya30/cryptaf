import { UploadFailure } from './uploadFailure';
declare var require: (id: string) => any;

import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDocs,
  getDocFromServer,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { getFirebaseServices } from '../config/firebase';
import {
  CryptoService,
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
    fileName: string,
    ownerKeyMode?: 'password-v1',
  ): Promise<StorageUploadResult>;
  supportsPasswordUploads?: boolean;
  downloadEncryptedBytes(downloadUrl: string): Promise<Uint8Array>;
  deleteOrphanedBlob?(publicId: string): Promise<void>;
  commitEncryptedRecord?(uid: string, id: string, record: Record<string, unknown>): Promise<string>;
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

type LegacyFileEnvelope = { ciphertext: string; iv: string; salt?: string; v?: number };

export interface VaultFileRecord {
  id: string;
  fileName: string;
  fileType: string;
  category: CryptafCategory | string;
  sizeBytes: number;
  downloadUrl: string;
  publicId?: string;
  isEncrypted?: boolean;
  encrypted?: boolean;
  schemaVersion?: number;
  encryptionVersion?: number;
  iv?: string;
  salt?: string;
  ownerWrappedDEK?: string | LegacyFileEnvelope;
  ownerWrapIv?: string;
  ownerKeyMode?: 'password-v1';
  ownerPasswordSalt?: string;
  nomineeWrappedDEK?: string | LegacyFileEnvelope;
  nomineeWrapIv?: string;
  nomineeSalt?: string;
  isInheritable: boolean;
  deleted?: boolean;
  favorite?: boolean;
  brokerAssetId?: string;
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
  failures: { itemNumber: number; message: string }[];
}

const crypto = new CryptoService();

export async function prepareAndUploadEncryptedFile(params: {
  uid: string;
  item: BatchUploadItem;
  category: CryptafCategory;
  ownerRootDEKBase64?: string;
  uploadPassword?: string;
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
    uploadPassword,
    isInheritable,
    nomineeOfflineKey,
    storage,
    writeRecord,
  } = params;

  if (uploadPassword !== undefined && (!storage.supportsPasswordUploads || uploadPassword.length < 12 || uploadPassword.length > 256 || !uploadPassword.trim())) {
    throw new UploadFailure('Password protection', 'Use a supported broker and a password of 12–256 characters.');
  }
  if (uploadPassword === undefined && !ownerRootDEKBase64) {
    throw new Error('Vault key must be unlocked before uploading encrypted files.');
  }
  if (isInheritable && (!nomineeOfflineKey || /\s/.test(nomineeOfflineKey) ||
      nomineeOfflineKey.length < 12 || new Set(nomineeOfflineKey).size < 4)) {
    throw new Error(
      'Inheritable files require a valid Nominee Offline Access Key.'
    );
  }

  // 1. Unique per-file 256-bit DEK and 12-byte AES-GCM nonce
  const fileDEK = crypto.generateDEK();
  const fileDEKBytes = base64ToBytes(fileDEK);
  const fileEnv = crypto.encryptFileGCM(item.bytes, fileDEK);

  // Keep password-protected files independent of the account's root key.
  const ownerPasswordSalt = uploadPassword === undefined ? undefined : crypto.generateSalt();
  const ownerWrappingKey = ownerPasswordSalt === undefined
    ? bytesToBase64(decodeFileBase64(ownerRootDEKBase64, 32))
    : await crypto.deriveKeyV2(uploadPassword!, ownerPasswordSalt, 600_000);
  const ownerWrapEnv = crypto.encryptFileGCM(fileDEKBytes, ownerWrappingKey);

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
    item.fileName,
    ownerPasswordSalt === undefined ? undefined : 'password-v1',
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
    schemaVersion: 2,
    encryptionVersion: 2,
    iv: fileEnv.ivBase64,
    ownerWrappedDEK: bytesToBase64(ownerWrapEnv.ciphertext),
    ownerWrapIv: ownerWrapEnv.ivBase64,
    ...(ownerPasswordSalt === undefined ? {} : { ownerKeyMode: 'password-v1', ownerPasswordSalt }),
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
    if (storage.commitEncryptedRecord) {
      return await storage.commitEncryptedRecord(uid, uploaded.publicId, recordPayload);
    }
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
    if (err instanceof UploadFailure) throw err;
    throw new UploadFailure('Firestore finalization',
      isDefiniteRejection ? 'The metadata write was rejected.' : 'The metadata write could not be confirmed.',
      undefined, !isDefiniteRejection);
  }
}

export async function executeBatchEncryptedUpload(params: {
  uid: string;
  items: BatchUploadItem[];
  alreadySucceededIds: Set<string>;
  alreadyUncertainIds?: Set<string>;
  category: CryptafCategory;
  ownerRootDEKBase64?: string;
  uploadPassword?: string;
  isInheritable: boolean;
  nomineeOfflineKey?: string;
  storage: StorageAdapter;
  writeRecord?: (record: Omit<VaultFileRecord, 'id'>) => Promise<string>;
}): Promise<BatchUploadOutcome> {
  const succeededIds: string[] = [];
  const definiteFailedIds: string[] = [];
  const uncertainIds: string[] = [];
  const failures: BatchUploadOutcome['failures'] = [];

  for (const [index, item] of params.items.entries()) {
    if (params.alreadyUncertainIds?.has(item.localId)) {
      uncertainIds.push(item.localId);
      continue;
    }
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
        uploadPassword: params.uploadPassword,
        isInheritable: params.isInheritable,
        nomineeOfflineKey: params.nomineeOfflineKey,
        storage: params.storage,
        writeRecord: params.writeRecord,
      });
      succeededIds.push(item.localId);
    } catch (err: any) {
      const message = err instanceof UploadFailure ? err.message : 'Upload preparation failed. Check that the vault is unlocked and try again.';
      failures.push({ itemNumber: index + 1, message });
      if (err?.isUncertain) {
        uncertainIds.push(item.localId);
      } else {
        definiteFailedIds.push(item.localId);
      }
    }
  }

  return { succeededIds, definiteFailedIds, uncertainIds, failures };
}

type OwnerEncryptionMetadata = Pick<VaultFileRecord,
  'isEncrypted' | 'encrypted' | 'encryptionVersion' | 'iv' | 'salt' |
  'ownerWrappedDEK' | 'ownerWrapIv' | 'isInheritable' | 'nomineeWrappedDEK' |
  'nomineeWrapIv' | 'nomineeSalt' | 'ownerKeyMode' | 'ownerPasswordSalt'>;

export function ownerFileEncryption(record: OwnerEncryptionMetadata) {
  const { encryptionVersion: version, encrypted, isEncrypted, ownerWrappedDEK } = record;
  if (encrypted !== undefined && isEncrypted !== undefined && encrypted !== isEncrypted) {
    throw new Error('Conflicting file encryption markers.');
  }
  if (record.ownerKeyMode !== undefined || record.ownerPasswordSalt !== undefined) {
    if (version !== 2 || isEncrypted !== true || record.ownerKeyMode !== 'password-v1') {
      throw new Error('Unsupported password encryption metadata.');
    }
    decodeFileBase64(record.ownerPasswordSalt, 16);
    return 'passwordV2';
  }
  if (version === 2 && isEncrypted === true) return 'v2';
  if (version !== undefined && version !== 1) {
    throw new Error('Unsupported file encryption version.');
  }
  const usesEnvelope = ownerWrappedDEK !== undefined || record.ownerWrapIv !== undefined ||
    record.isInheritable === true || record.nomineeWrappedDEK !== undefined ||
    record.nomineeWrapIv !== undefined || record.nomineeSalt !== undefined;
  if (usesEnvelope) {
    if (encrypted === true && ownerWrappedDEK && typeof ownerWrappedDEK === 'object' &&
        record.ownerWrapIv === undefined && record.salt) return 'legacyGcm';
    throw new Error('Malformed file encryption envelope.');
  }
  if (encrypted === true) return 'legacyPasswordCbc';
  if (isEncrypted === true && record.salt === undefined) return 'legacyRootCbc';
  if (version === undefined && (encrypted === false || isEncrypted === false) &&
      record.iv === undefined && record.salt === undefined) return 'plaintext';
  throw new Error('Missing or malformed file encryption metadata.');
}

function decodeFileBase64(value: unknown, expectedLength: number): Uint8Array {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('Malformed file encryption metadata.');
  }
  const bytes = base64ToBytes(value);
  if (bytes.length !== expectedLength || bytesToBase64(bytes) !== value) {
    throw new Error('Malformed file encryption metadata.');
  }
  return bytes;
}

export async function decryptVaultFileForOwner(params: {
  record: VaultFileRecord;
  ownerRootDEKBase64?: string | null;
  legacyVaultPassword?: string;
  storage: StorageAdapter;
}): Promise<Uint8Array> {
  const { record, ownerRootDEKBase64, legacyVaultPassword, storage } = params;
  if (record.deleted === true) throw new Error('This file is in Trash.');
  const mode = ownerFileEncryption(record);
  let fileDEK: string;
  let iv = record.iv;
  if (mode === 'v2' || mode === 'passwordV2' || mode === 'legacyGcm') {
    if (mode === 'v2' && !ownerRootDEKBase64) throw new Error('Unlock your vault to open this file.');
    if ((mode === 'legacyGcm' || mode === 'passwordV2') && !legacyVaultPassword) throw new Error('Enter the password originally used for this file.');
    decodeFileBase64(iv, 12);
    let wrapped = record.ownerWrappedDEK;
    let wrapIv = record.ownerWrapIv;
    // The v2 JSON representation was accepted by earlier Expo builds.
    if (mode === 'v2' && typeof wrapped === 'string' && wrapped.startsWith('{') && wrapIv === undefined) {
      wrapped = JSON.parse(wrapped) as LegacyFileEnvelope;
    }
    if (mode === 'passwordV2' && typeof wrapped !== 'string') throw new Error('Malformed password envelope.');
    if (wrapped && typeof wrapped === 'object') {
      if (wrapIv !== undefined || (wrapped.v !== undefined && wrapped.v !== 1) ||
          (mode === 'legacyGcm' && wrapped.salt !== undefined && wrapped.salt !== record.salt)) {
        throw new Error('Malformed file encryption envelope.');
      }
      wrapIv = wrapped.iv;
      wrapped = wrapped.ciphertext;
    }
    decodeFileBase64(wrapIv, 12);
    const wrapperBytes = decodeFileBase64(wrapped, mode === 'legacyGcm' ? 60 : 48);
    const wrappingKey = mode === 'v2'
      ? bytesToBase64(decodeFileBase64(ownerRootDEKBase64, 32))
      : mode === 'passwordV2'
        ? await crypto.deriveKeyV2(legacyVaultPassword!, record.ownerPasswordSalt!, 600_000)
        : crypto.deriveKey(legacyVaultPassword!, record.salt!);
    const opened = crypto.decryptFileGCM(wrapperBytes, wrappingKey, wrapIv!);
    fileDEK = mode !== 'legacyGcm' ? bytesToBase64(opened) : new TextDecoder('utf-8', { fatal: true }).decode(opened);
    decodeFileBase64(fileDEK, 32);
    return crypto.decryptFileGCM(await storage.downloadEncryptedBytes(record.downloadUrl), fileDEK, iv!);
  }
  if (mode === 'plaintext') return storage.downloadEncryptedBytes(record.downloadUrl);
  if (mode === 'legacyPasswordCbc') {
    if (!legacyVaultPassword) throw new Error('Enter the password originally used for this file.');
    fileDEK = crypto.deriveKey(legacyVaultPassword, record.salt || 'DefaultCryptafSalt123!@#');
    iv = iv || undefined;
  } else {
    if (!ownerRootDEKBase64) throw new Error('Unlock your vault to open this file.');
    fileDEK = bytesToBase64(decodeFileBase64(ownerRootDEKBase64, 32));
    decodeFileBase64(iv, 16);
  }
  if (iv !== undefined) decodeFileBase64(iv, 16);
  return crypto.decryptFile(await storage.downloadEncryptedBytes(record.downloadUrl), fileDEK, iv);
}

type NomineeEncryptedRecord = Pick<VaultFileRecord,
  'downloadUrl' | 'isInheritable' | 'encryptionVersion' | 'iv' |
  'salt' | 'nomineeSalt' | 'nomineeWrapIv' | 'deleted' | 'encrypted' |
  'isEncrypted' | 'nomineeWrappedDEK'>;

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

function readFileRecord(id: string, data: Record<string, unknown>): VaultFileRecord {
  return {
    ...(data as Omit<VaultFileRecord, 'id'>),
    id,
    fileName: String(data.name ?? data.fileName ?? 'Unknown File'),
    fileType: String(data.type ?? data.fileType ?? 'Unknown'),
    downloadUrl: String(data.downloadUrl ?? data.fileUrl ?? data.url ??
      data.file_url ?? data.link ?? data.cloudinaryUrl ?? ''),
  };
}

export async function fetchActiveVaultFile(uid: string, id: string): Promise<VaultFileRecord> {
  const { auth, db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  if (auth?.currentUser?.uid !== uid) throw new Error('Vault session changed.');
  const data = (await getDocFromServer(doc(db, 'users', uid, 'files', id))).data();
  if (auth.currentUser?.uid !== uid) throw new Error('Vault session changed.');
  if (!data || data.deleted === true) throw new Error('File is no longer available in your vault.');
  return readFileRecord(id, data);
}

export type FileDetailsChange =
  | { kind: 'rename'; name: string }
  | { kind: 'move'; category: CryptafCategory }
  | { kind: 'favorite' };

export async function updateVaultFileDetails(
  uid: string, id: string, change: FileDetailsChange,
): Promise<VaultFileRecord> {
  const { auth, db } = getFirebaseServices();
  const user = auth?.currentUser;
  if (!db || user?.uid !== uid) throw new Error('Vault session changed.');
  const ref = doc(db, 'users', uid, 'files', id);
  return runTransaction(db, async tx => {
    const current = (await tx.get(ref)).data();
    if (auth?.currentUser !== user) throw new Error('Vault session changed.');
    if (!current || current.deleted === true) throw new Error('File is no longer available.');
    if ('brokerAssetId' in current || readFileRecord(id, current).downloadUrl.startsWith('cryptaf-asset:')) {
      throw new Error('This file requires broker support for metadata changes.');
    }
    let patch: Record<string, string | boolean>;
    if (change.kind === 'rename') {
      const name = change.name.trim();
      if (!name || name.length > 255 || /[\\/]/.test(name)) throw new Error('Enter a valid file name.');
      patch = { name, fileName: name };
    } else if (change.kind === 'move') {
      patch = { category: change.category };
    } else {
      patch = { favorite: current.favorite !== true };
    }
    tx.update(ref, patch);
    return readFileRecord(id, { ...current, ...patch });
  });
}

export async function fetchUserVaultFiles(
  uid: string,
  includeDeleted: boolean = false
): Promise<VaultFileRecord[]> {
  const { db } = getFirebaseServices();
  if (!db) return [];
  const files = collection(db, 'users', uid, 'files');
  if (!includeDeleted) {
    const active = await getDocs(files);
    return active.docs
      .filter(d => d.data().deleted !== true)
      .map(d => readFileRecord(d.id, d.data()));
  }
  const [inline, trash] = await Promise.all([
    getDocs(query(files, where('deleted', '==', true))),
    getDocs(collection(db, 'users', uid, 'trash')),
  ]);
  const records = new Map(inline.docs.map(d => [d.id, readFileRecord(d.id, d.data())]));
  for (const d of trash.docs) records.set(d.id, readFileRecord(d.id, d.data()));
  return [...records.values()];
}

async function brokerTransition(uid: string, fileId: string, action: string): Promise<boolean> {
  const { db, auth } = getFirebaseServices();
  if (!db || auth?.currentUser?.uid !== uid) throw new Error('Vault session changed.');
  const [active, trash] = await Promise.all([
    getDocFromServer(doc(db, 'users', uid, 'files', fileId)),
    getDocFromServer(doc(db, 'users', uid, 'trash', fileId)),
  ]);
  if (![active, trash].some(snapshot => typeof snapshot.data()?.brokerAssetId === 'string')) return false;
  const { callVaultBroker } = await import('./cloudinaryService');
  await callVaultBroker(uid, { action, id: fileId });
  return true;
}

export async function softDeleteVaultFile(
  uid: string,
  fileId: string,
  deleted: boolean
): Promise<void> {
  if (await brokerTransition(uid, fileId, deleted ? 'trash' : 'restore')) return;
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const active = doc(db, 'users', uid, 'files', fileId);
  const trash = doc(db, 'users', uid, 'trash', fileId);
  await runTransaction(db, async transaction => {
    const current = (await transaction.get(active)).data();
    const trashed = (await transaction.get(trash)).data();
    if (current && trashed) throw new Error('This file exists in both Vault and Trash.');
    if (deleted) {
      if (trashed || current?.deleted === true) return;
      if (!current) throw new Error('File is no longer available.');
      transaction.set(trash, { ...current, deleted: true, deletedAt: serverTimestamp() });
      transaction.delete(active);
    } else if (trashed) {
      const { deletedAt, ...metadata } = trashed;
      transaction.set(active, { ...metadata, deleted: false });
      transaction.delete(trash);
    } else if (current?.deleted === true) {
      transaction.update(active, { deleted: false, deletedAt: deleteField() });
    } else if (!current) {
      throw new Error('File is no longer available.');
    }
  });
}

export async function permanentlyDeleteVaultFile(
  uid: string,
  fileId: string
): Promise<void> {
  if (await brokerTransition(uid, fileId, 'delete')) return;
  const { db } = getFirebaseServices();
  if (!db) throw new Error('Firestore is unavailable.');
  const active = doc(db, 'users', uid, 'files', fileId);
  const trash = doc(db, 'users', uid, 'trash', fileId);
  await runTransaction(db, async transaction => {
    const trashed = await transaction.get(trash);
    const current = (await transaction.get(active)).data();
    if (current && trashed.exists()) throw new Error('This file exists in both Vault and Trash.');
    if (trashed.exists()) {
      transaction.delete(trash);
    } else if (current?.deleted === true) {
      transaction.delete(active);
    } else {
      throw new Error('File is no longer in Trash.');
    }
  });
}
