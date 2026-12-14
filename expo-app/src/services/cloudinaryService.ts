declare var process: { env: Record<string, string | undefined> };

import { IS_ACADEMIC_REVIEW, IS_PROVIDER_STAGING, USE_FIREBASE_EMULATOR, getFirebaseServices, stagingProjectId } from '../config/firebase';
import { bytesToBase64, CryptoService } from './cryptoService';
import { secureRandomBytes } from './secureRandom';
import {
  PersistentExpoFileStorageAdapter,
  StorageAdapter,
  StorageUploadResult,
} from './vaultService';

export const MAX_CLOUDINARY_UPLOAD_BYTES = 25 * 1024 * 1024;
const DELIVERY_ORIGIN = 'https://res.cloudinary.com';

export class CloudinaryStorageAdapter implements StorageAdapter {
  private cloudName: string;
  private uploadPreset?: string;
  private folder?: string;
  private fetchImpl: typeof fetch;

  constructor(params: {
    cloudName: string;
    uploadPreset?: string;
    downloadOnly?: boolean;
    folder?: string;
    fetchImpl?: typeof fetch;
  }) {
    const cloudName = params.cloudName.trim();
    const preset = params.uploadPreset?.trim();
    const folder = params.folder?.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cloudName)) {
      throw new Error('A valid Cloudinary cloud name is required.');
    }
    if ((!preset && !params.downloadOnly) || (preset && !/^[a-zA-Z0-9_-]{1,128}$/.test(preset))) {
      throw new Error('An explicit Cloudinary upload preset is required.');
    }
    if (params.folder !== undefined && (!folder || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(folder) || folder.length > 128)) {
      throw new Error('Invalid Cloudinary folder.');
    }
    if (!params.fetchImpl && process.env.EXPO_PUBLIC_USE_RN_FETCH === '1') {
      throw new Error('Cloudinary transfers require the standard Expo fetch implementation.');
    }
    this.cloudName = cloudName;
    this.uploadPreset = params.downloadOnly ? undefined : preset;
    this.folder = folder;
    this.fetchImpl = params.fetchImpl || fetch;
  }

  private validateDeliveryUrl(value: string): URL {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error('Invalid Cloudinary delivery URL.');
    }
    const [cloud, resource, delivery, ...asset] = url.pathname.slice(1).split('/');
    if (url.origin !== DELIVERY_ORIGIN || url.username || url.password ||
        cloud !== this.cloudName || !['raw', 'image', 'video'].includes(resource) ||
        !['upload', 'authenticated', 'private'].includes(delivery) || !asset.some(Boolean)) {
      throw new Error('Invalid Cloudinary delivery origin or asset path.');
    }
    return url;
  }

  async uploadEncryptedBytes(
    _fileId: string,
    encryptedBytes: Uint8Array,
    _fileName: string
  ): Promise<StorageUploadResult> {
    if (!this.uploadPreset) throw new Error('Existing Cloudinary delivery is download-only.');
    if (encryptedBytes.length > MAX_CLOUDINARY_UPLOAD_BYTES) {
      throw new Error('Encrypted file exceeds 25 MB upload limit.');
    }
    const random = secureRandomBytes(16);
    const assetId = Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('') + '.enc';
    const endpoint = 'https://api.cloudinary.com/v1_1/' + this.cloudName + '/raw/upload';
    const formData = new FormData();
    formData.append('upload_preset', this.uploadPreset);
    if (this.folder) formData.append('folder', this.folder);
    formData.append('file', 'data:application/octet-stream;base64,' + bytesToBase64(encryptedBytes));
    formData.append('public_id', assetId);

    const res = await this.fetchImpl(endpoint, {
      method: 'POST',
      body: formData,
      redirect: 'error',
      credentials: 'omit',
    });
    if (!res.ok || res.redirected) {
      throw new Error('Cloudinary upload failed (' + res.status + ').');
    }
    const json = (await res.json()) as { secure_url?: unknown; public_id?: unknown };
    if (typeof json.secure_url !== 'string' || typeof json.public_id !== 'string' ||
        !/^[a-zA-Z0-9._/-]{1,1024}$/.test(json.public_id)) {
      throw new Error('Cloudinary returned invalid asset metadata.');
    }
    return {
      downloadUrl: this.validateDeliveryUrl(json.secure_url).href,
      publicId: json.public_id,
    };
  }

  async downloadEncryptedBytes(downloadUrl: string): Promise<Uint8Array> {
    const url = this.validateDeliveryUrl(downloadUrl);
    const res = await this.fetchImpl(url.href, { redirect: 'error', credentials: 'omit' });
    if (!res.ok || res.redirected) {
      throw new Error('Cloudinary download failed (' + res.status + ').');
    }

    const contentLength = res.headers.get('Content-Length');
    if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_CLOUDINARY_UPLOAD_BYTES)) {
      await res.body?.cancel().catch(() => {});
      throw new Error('Encrypted file exceeds 25 MB download limit or has an invalid size.');
    }
    if (!res.body) throw new Error('Cloudinary download requires a streaming response.');
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Encrypted asset download timed out.')), 30_000);
    });
    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), deadline]);
        if (done) break;
        length += value.length;
        if (length > MAX_CLOUDINARY_UPLOAD_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error('Encrypted file exceeds 25 MB download limit.');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }
}

export async function callVaultBroker(uid: string, body: Record<string, unknown>) {
  if (!IS_PROVIDER_STAGING) throw new Error('Trusted storage requires the isolated provider staging build.');
  const auth = getFirebaseServices().auth;
  const user = auth?.currentUser;
  if (!user || user.uid !== uid) throw new Error('Vault session changed.');
  const token = await user.getIdToken();
  if (auth?.currentUser !== user) throw new Error('Vault session changed.');
  const project = stagingProjectId();
  const endpoint = IS_ACADEMIC_REVIEW
    ? new URL(process.env.EXPO_PUBLIC_CRYPTAF_REVIEW_BROKER_URL || '')
    : new URL('https://us-central1-' + project + '.cloudfunctions.net/vaultAssets');
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.pathname !== '/vaultAssets' || endpoint.port || endpoint.search || endpoint.hash) {
    throw new Error('The review broker needs an explicit HTTPS endpoint.');
  }
  const response = await brokerFetch(endpoint.href, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (auth?.currentUser !== user) throw new Error('Vault session changed.');
  if (!response.ok) throw new Error('Trusted vault operation failed (' + response.status + ').');
  return response.json();
}

async function brokerFetch(url: string, init: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(url, {
      ...init, redirect: 'error', credentials: 'omit', signal: controller.signal,
    });
    if (response.redirected) throw new Error('Unexpected vault redirect.');
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function brokerCloudinaryUrl(value: string, operation: 'raw/upload' | 'asset/download'): URL {
  const parsed = new URL(value);
  const cloud = process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME;
  if (!cloud || !/^[a-zA-Z0-9_-]+$/.test(cloud) ||
      parsed.origin !== 'https://api.cloudinary.com' || parsed.username || parsed.password || parsed.hash ||
      parsed.pathname !== '/v1_1/' + cloud + '/' + operation) {
    throw new Error('Unexpected staging Cloudinary endpoint.');
  }
  return parsed;
}

export class BrokerStorageAdapter implements StorageAdapter {
  async uploadEncryptedBytes(_fileId: string, encrypted: Uint8Array): Promise<StorageUploadResult> {
    const uid = getFirebaseServices().auth?.currentUser?.uid;
    if (!uid) throw new Error('Sign in to upload encrypted files.');
    const prefix = IS_ACADEMIC_REVIEW ? process.env.EXPO_PUBLIC_CRYPTAF_REVIEW_RUN_ID || '' : '';
    if (IS_ACADEMIC_REVIEW && !/^review_[a-z0-9]{8,24}_$/.test(prefix)) {
      throw new Error('A review run ID is required.');
    }
    const id = prefix + new CryptoService().generateDEK().replace(/[+/=]/g, '_');
    const result = await callVaultBroker(uid, { action: 'begin', id, bytes: encrypted.length });
    const endpoint = brokerCloudinaryUrl(result.upload.url, 'raw/upload');
    const form = new FormData();
    for (const [key, value] of Object.entries(result.upload.fields)) form.append(key, String(value));
    form.append('file', 'data:application/octet-stream;base64,' + bytesToBase64(encrypted));
    const response = await brokerFetch(endpoint.href, { method: 'POST', body: form });
    if (!response.ok) throw new Error('Encrypted transfer failed (' + response.status + ').');
    if (getFirebaseServices().auth?.currentUser?.uid !== uid) throw new Error('Vault session changed.');
    return { publicId: id, downloadUrl: 'cryptaf-asset:' + id };
  }

  async commitEncryptedRecord(uid: string, id: string, record: Record<string, unknown>) {
    const result = await callVaultBroker(uid, { action: 'finalize', id, record });
    if (result.state !== 'active' || result.id !== id) throw new Error('Encrypted file was not confirmed.');
    return id;
  }

  async downloadEncryptedBytes(locator: string, ownerUid?: string): Promise<Uint8Array> {
    const auth = getFirebaseServices().auth;
    const user = auth?.currentUser;
    if (!user) throw new Error('Sign in to open encrypted files.');
    if (!locator.startsWith('cryptaf-asset:')) {
      const encrypted = await new CloudinaryStorageAdapter({
        cloudName: process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME || '',
        downloadOnly: true,
      }).downloadEncryptedBytes(locator);
      if (auth?.currentUser !== user) throw new Error('Vault session changed.');
      return encrypted;
    }
    const uid = user.uid;
    const id = locator.slice('cryptaf-asset:'.length);
    const { url } = await callVaultBroker(uid, ownerUid
      ? { action: 'nominee-download', id, ownerUid }
      : { action: 'download', id });
    const parsed = brokerCloudinaryUrl(url, 'asset/download');
    const response = await brokerFetch(parsed.href, {});
    const reader = response.body?.getReader();
    if (!response.ok || !reader) throw new Error('Encrypted asset download failed.');
    const chunks: Uint8Array[] = [];
    let length = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Encrypted asset download timed out.')), 30_000);
    });
    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), deadline]);
        if (getFirebaseServices().auth?.currentUser?.uid !== uid) throw new Error('Vault session changed.');
        if (done) break;
        length += value.length;
        if (length > MAX_CLOUDINARY_UPLOAD_BYTES) throw new Error('Encrypted asset exceeds the download limit.');
        chunks.push(value);
      }
    } finally {
      if (timeout) clearTimeout(timeout);
      void reader.cancel().catch(() => {});
    }
    const encrypted = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      encrypted.set(chunk, offset);
      offset += chunk.length;
    }
    return encrypted;
  }
}

const localTestFallback = new PersistentExpoFileStorageAdapter();

export function getActiveStorageAdapter(): StorageAdapter {
  if (IS_PROVIDER_STAGING) {
    return new BrokerStorageAdapter();
  }
  if (USE_FIREBASE_EMULATOR && process.env.EXPO_PUBLIC_ALLOW_ISOLATED_CLOUDINARY_IN_EMULATOR !== 'true') {
    return localTestFallback;
  }
  const folder = USE_FIREBASE_EMULATOR ? process.env.EXPO_PUBLIC_CLOUDINARY_TEST_FOLDER?.trim() : undefined;
  if (USE_FIREBASE_EMULATOR && !folder) {
    throw new Error('Cloudinary emulator opt-in requires an explicit test folder.');
  }
  return new CloudinaryStorageAdapter({
    cloudName: process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME || '',
    uploadPreset: process.env.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET,
    folder,
  });
}
