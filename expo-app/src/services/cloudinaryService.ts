declare var process: { env: Record<string, string | undefined> };

import { bytesToBase64 } from './cryptoService';
import {
  PersistentExpoFileStorageAdapter,
  StorageAdapter,
  StorageUploadResult,
} from './vaultService';

export class CloudinaryStorageAdapter implements StorageAdapter {
  private cloudName: string;
  private uploadPreset: string;
  private fetchImpl: typeof fetch;

  constructor(params: {
    cloudName: string;
    uploadPreset?: string;
    fetchImpl?: typeof fetch;
  }) {
    if (!params.cloudName.trim()) {
      throw new Error('Cloudinary cloudName is required.');
    }
    this.cloudName = params.cloudName.trim();
    this.uploadPreset = params.uploadPreset?.trim() || 'cryptaf_vault';
    this.fetchImpl = params.fetchImpl || fetch;
  }

  async uploadEncryptedBytes(
    fileId: string,
    encryptedBytes: Uint8Array,
    fileName: string
  ): Promise<StorageUploadResult> {
    const endpoint = `https://api.cloudinary.com/v1_1/${this.cloudName}/raw/upload`;
    const formData = new FormData();
    formData.append('upload_preset', this.uploadPreset);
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
  if (cloudName.trim()) {
    return new CloudinaryStorageAdapter({
      cloudName,
      uploadPreset:
        process.env.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET || 'cryptaf_vault',
    });
  }
  return localTestFallback;
}
