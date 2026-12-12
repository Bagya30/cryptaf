import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

const SHARE_GRACE_MS = 60_000;

function exportCache(): Directory {
  return new Directory(Paths.cache, 'cryptaf-decrypted-exports-v1');
}

function nativeFileSharing(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

export function clearPreviousExportCache(): void {
  if (!nativeFileSharing()) return;
  try {
    const cache = exportCache();
    if (cache.exists) cache.delete();
  } catch {
    // The OS may remove or deny access to the cache. A later launch retries cleanup.
  }
}

function removeExport(directory: Directory): void {
  try {
    if (directory.exists) directory.delete();
  } catch {
    // The next app launch retries cleanup if the directory is still present.
  }
}

export async function shareDecryptedFile(
  originalName: string,
  mimeType: string,
  bytes: Uint8Array,
  mayShare: () => boolean
): Promise<void> {
  if (!nativeFileSharing() || !(await Sharing.isAvailableAsync())) {
    throw new Error('Native file sharing is unavailable.');
  }
  if (!mayShare()) return;

  const cache = exportCache();
  cache.create({ idempotent: true, intermediates: true });
  const directory = new Directory(cache, randomUUID());
  directory.create();
  const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 180);
  const copy = bytes.slice();
  let handedOff = false;
  try {
    const file = new File(directory, safeName || 'vault_file');
    file.create();
    await file.write(copy);
    if (!mayShare()) return;
    await Sharing.shareAsync(file.uri, { mimeType });
    handedOff = true;
  } finally {
    copy.fill(0);
    if (handedOff) {
      // Give the receiving application time to open the OS-granted file URI.
      setTimeout(() => removeExport(directory), SHARE_GRACE_MS);
    } else {
      removeExport(directory);
    }
  }
}
