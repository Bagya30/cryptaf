declare var process: { env: Record<string, string | undefined> };

import { IS_PROVIDER_STAGING, USE_FIREBASE_EMULATOR } from '../config/firebase';
import { bytesToBase64 } from './cryptoService';
import {
  PersistentExpoFileStorageAdapter,
  StorageAdapter,
  StorageUploadResult,
} from './vaultService';

export const MAX_CLOUDINARY_UPLOAD_BYTES = 25 * 1024 * 1024;
const DELIVERY_ORIGIN = 'https://res.cloudinary.com';

export class CloudinaryStorageAdapter implements StorageAdapter {
  private cloudName: string;
  private uploadPreset: string;
  private folder?: string;
  private fetchImpl: typeof fetch;

  constructor(params: {
    cloudName: string;
    uploadPreset?: string;
    folder?: string;
    fetchImpl?: typeof fetch;
  }) {
    const cloudName = params.cloudName.trim();
    const preset = params.uploadPreset?.trim();
    const folder = params.folder?.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cloudName)) {
      throw new Error('A valid Cloudinary cloud name is required.');
    }
    if (!preset || !/^[a-zA-Z0-9_-]{1,128}$/.test(preset)) {
      throw new Error('An explicit Cloudinary upload preset is required.');
    }
    if (params.folder !== undefined && (!folder || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(folder) || folder.length > 128)) {
      throw new Error('Invalid Cloudinary folder.');
    }
    if (!params.fetchImpl && process.env.EXPO_PUBLIC_USE_RN_FETCH === '1') {
      throw new Error('Cloudinary transfers require the standard Expo fetch implementation.');
    }
    this.cloudName = cloudName;
    this.uploadPreset = preset;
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
    if (encryptedBytes.length > MAX_CLOUDINARY_UPLOAD_BYTES) {
      throw new Error('Encrypted file exceeds 25 MB upload limit.');
    }
    const random = globalThis.crypto.getRandomValues(new Uint8Array(16));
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
    try {
      for (;;) {
        const { done, value } = await reader.read();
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

const localTestFallback = new PersistentExpoFileStorageAdapter();

export function getActiveStorageAdapter(): StorageAdapter {
  if (IS_PROVIDER_STAGING) {
    throw new Error('Staging vault files require authorized Cloudinary storage.');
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
