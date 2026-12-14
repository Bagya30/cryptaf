import * as FileSystem from 'expo-file-system/legacy';
import { randomUUID } from 'expo-crypto';
import { base64ToBytes } from './cryptoService';

import { BROKER_MAX_PLAINTEXT_BYTES } from './vaultBrokerConfig';
import { IS_PROVIDER_STAGING } from '../config/firebase';

const maxUploadBytes = IS_PROVIDER_STAGING ? BROKER_MAX_PLAINTEXT_BYTES : 25 * 1024 * 1024;

export async function readUploadBytes(uri: string): Promise<Uint8Array> {
  // Keep the picker URI intact. Decoding or rebuilding it can break Android's grant.
  const isContent = uri.startsWith('content://');
  if (!isContent && !uri.startsWith('file:///')) {
    throw new Error('Select a local file again to grant Cryptaf access.');
  }
  const cache = FileSystem.cacheDirectory;
  if (isContent && !cache) throw new Error('Cryptaf cannot open its temporary cache.');
  const copy = isContent ? cache + 'cryptaf-upload-' + randomUUID() : null;
  const readableUri = copy ?? uri;
  try {
    // ContentResolver opens the granted document and copies it to Expo Go's project cache.
    // A picker or camera file URI is already local and needs no extra copy.
    if (copy) await FileSystem.copyAsync({ from: uri, to: copy });
    const info = await FileSystem.getInfoAsync(readableUri);
    if (!info.exists || info.isDirectory) {
      throw new Error('The selected file is missing. Select it again.');
    }
    if (info.size <= 0 || info.size > maxUploadBytes) {
      throw new Error(IS_PROVIDER_STAGING
        ? 'Select a non-empty file up to 9,999,984 bytes.'
        : 'Select a non-empty file up to 25 MB.');
    }
    const encoded = await FileSystem.readAsStringAsync(readableUri, { encoding: FileSystem.EncodingType.Base64 });
    const bytes = base64ToBytes(encoded);
    if (bytes.length !== info.size) {
      bytes.fill(0);
      throw new Error('The selected file could not be read completely.');
    }
    return bytes;
  } finally {
    if (copy) await FileSystem.deleteAsync(copy, { idempotent: true }).catch(() => {});
  }
}

export async function removeOwnedUploadCacheFile(uri: string): Promise<void> {
  const cache = FileSystem.cacheDirectory;
  if (!cache || !uri.startsWith(cache)) return;
  const relative = uri.slice(cache.length);
  // Never delete a content URI or a path outside this app's cache.
  if (!/^(?:[A-Za-z0-9_.%-]+\/)*[A-Za-z0-9_.%-]+$/.test(relative)) return;
  try {
    if (relative.split('/').some(part => {
      const decoded = decodeURIComponent(part);
      return decoded === '.' || decoded === '..' || /[\\/]/.test(decoded);
    })) return;
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Native cache files may already have been removed.
  }
}
