declare var process: { env: Record<string, string | undefined> };

import { USE_FIREBASE_EMULATOR } from '../config/firebase';
import { bytesToBase64 } from './cryptoService';
import {
  PersistentExpoFileStorageAdapter,
  StorageAdapter,
  StorageUploadResult,
} from './vaultService';

export const MAX_CLOUDINARY_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB client guard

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
    if (!params.cloudName.trim()) {
      throw new Error('Cloudinary cloudName is required.');
    }
    this.cloudName = params.cloudName.trim();
    this.uploadPreset = params.uploadPreset?.trim() || 'cryptaf_vault';
    this.folder = params.folder?.trim() || undefined;
    this.fetchImpl = params.fetchImpl || fetch;
  }

  async uploadEncryptedBytes(
    fileId: string,
    encryptedBytes: Uint8Array,
    fileName: string
  ): Promise<StorageUploadResult> {
    if (encryptedBytes.length > MAX_CLOUDINARY_UPLOAD_BYTES) {
      throw new Error('Encrypted file exceeds 25 MB upload limit.');
    }
    const endpoint = `https://api.cloudinary.com/v1_1/${this.cloudName}/raw/upload`;
    const formData = new FormData();
    formData.append('upload_preset', this.uploadPreset);
    if (this.folder) {
      formData.append('folder', this.folder);
    }
    formData.append(
      'file',
      `data:application/octet-stream;base64,${bytesToBase64(encryptedBytes)}`
    );
    formData.append('public_id', `${fileId}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`);

    const res = await this.fetchImpl(endpoint, {
      method: 'POST',
      body: formData as any,
    });
    if (!res.ok) {
      throw new Error(`Cloudinary upload failed (${res.status}).`);
    }
    const json = (await res.json()) as { secure_url?: string; public_id?: string };
    if (!json.secure_url) {
      throw new Error('Cloudinary response missing secure_url.');
    }
    return {
      downloadUrl: json.secure_url,
      publicId: json.public_id || fileId,
    };
  }

  async downloadEncryptedBytes(downloadUrl: string): Promise<Uint8Array> {
    const res = await this.fetchImpl(downloadUrl);
    if (!res.ok) {
      throw new Error(`Cloudinary download failed (${res.status}).`);
    }
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }
}

const localTestFallback = new PersistentExpoFileStorageAdapter();

/**
 * Uses CloudinaryStorageAdapter when EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME is configured,
 * and falls back to PersistentExpoFileStorageAdapter strictly for isolated local/emulator tests.
 */
export function getActiveStorageAdapter(): StorageAdapter {
  const cloudName = process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME || '';
  const allowInEmulator =
    process.env.EXPO_PUBLIC_ALLOW_ISOLATED_CLOUDINARY_IN_EMULATOR === 'true';
  if (USE_FIREBASE_EMULATOR && !allowInEmulator) {
    return localTestFallback;
  }
  if (cloudName.trim()) {
    return new CloudinaryStorageAdapter({
      cloudName,
      uploadPreset:
        process.env.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET || 'cryptaf_vault',
      folder: USE_FIREBASE_EMULATOR
        ? process.env.EXPO_PUBLIC_CLOUDINARY_TEST_FOLDER || 'cryptaf_test_sandbox'
        : undefined,
    });
  }
  return localTestFallback;
}
