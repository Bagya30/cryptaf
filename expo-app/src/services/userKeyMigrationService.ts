import {
  CryptoService,
  GCMEnvelope,
  GCMEnvelopeMap,
  base64ToBytes,
  bytesToBase64,
} from './cryptoService';

export interface UserKeyBundle {
  keyVersion: 2;
  passwordSalt: string;
  recoverySalt: string;
  passwordWrappedRootDEK: GCMEnvelopeMap;
  recoveryWrappedRootDEK: GCMEnvelopeMap;
}

export interface LegacyRecord {
  id: string;
  cryptoVersion?: number;
  legacyCiphertext?: string; // <iv>:<base64> AES-CBC
  gcmEnvelope?: GCMEnvelopeMap;
  migratedAt?: string;
}

export interface MigrationResult {
  migratedCount: number;
  skippedCount: number;
  failedIds: string[];
  records: LegacyRecord[];
}

const crypto = new CryptoService();
const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder('utf-8', { fatal: true });

export async function createUserKeyBundle(
  masterPassword: string,
  recoveryPhrase: string,
  bundleCrypto = crypto
): Promise<{ bundle: UserKeyBundle; rootDEKBase64: string }> {
  const rootDEKBase64 = bundleCrypto.generateDEK();
  const rootDEKBytes = base64ToBytes(rootDEKBase64);
  const passwordSalt = bundleCrypto.generateSalt();
  const recoverySalt = bundleCrypto.generateSalt();

  const passwordKEK = await bundleCrypto.deriveKeyV2(masterPassword, passwordSalt);
  const recoveryKEK = await bundleCrypto.deriveKeyV2(recoveryPhrase, recoverySalt);

  const passwordEnv = bundleCrypto.encryptFileGCM(
    rootDEKBytes,
    passwordKEK,
    undefined,
    passwordSalt
  );
  const recoveryEnv = bundleCrypto.encryptFileGCM(
    rootDEKBytes,
    recoveryKEK,
    undefined,
    recoverySalt
  );

  return {
    rootDEKBase64,
    bundle: {
      keyVersion: 2,
      passwordSalt,
      recoverySalt,
      passwordWrappedRootDEK: { ...passwordEnv.toMap(), v: 2 },
      recoveryWrappedRootDEK: { ...recoveryEnv.toMap(), v: 2 },
    },
  };
}

export async function unwrapRootDEKWithPassword(
  bundle: UserKeyBundle,
  masterPassword: string
): Promise<string> {
  const kek = await crypto.deriveKeyV2(masterPassword, bundle.passwordSalt);
  const env = GCMEnvelope.fromMap(bundle.passwordWrappedRootDEK);
  const dekBytes = crypto.decryptFileGCM(env.ciphertext, kek, env.ivBase64);
  return bytesToBase64(dekBytes);
}

export async function unwrapRootDEKWithRecovery(
  bundle: UserKeyBundle,
  recoveryPhrase: string
): Promise<string> {
  const kek = await crypto.deriveKeyV2(recoveryPhrase, bundle.recoverySalt);
  const env = GCMEnvelope.fromMap(bundle.recoveryWrappedRootDEK);
  const dekBytes = crypto.decryptFileGCM(env.ciphertext, kek, env.ivBase64);
  return bytesToBase64(dekBytes);
}

export async function rewrapRootDEKForPasswordChange(
  bundle: UserKeyBundle,
  oldPassword: string,
  newPassword: string,
  bundleCrypto = crypto
): Promise<UserKeyBundle> {
  const rootDEK = await unwrapRootDEKWithPassword(bundle, oldPassword);
  const newSalt = bundleCrypto.generateSalt();
  const newKEK = await bundleCrypto.deriveKeyV2(newPassword, newSalt);
  const newEnv = bundleCrypto.encryptFileGCM(
    base64ToBytes(rootDEK),
    newKEK,
    undefined,
    newSalt
  );
  const updated = {
    ...bundle,
    passwordSalt: newSalt,
    passwordWrappedRootDEK: { ...newEnv.toMap(), v: 2 },
  };
  if (await unwrapRootDEKWithPassword(updated, newPassword) !== rootDEK) {
    throw new Error('Could not verify the new vault passphrase.');
  }
  return updated;
}

/**
 * Resumable, idempotent migration from legacy CBC / shared-key records to
 * per-user AES-256-GCM records under rootDEKBase64.
 */
export function migrateLegacyRecordsBatch(
  records: LegacyRecord[],
  legacyKeyBase64: string,
  rootDEKBase64: string,
  maxToProcess: number = records.length
): MigrationResult {
  let migratedCount = 0;
  let skippedCount = 0;
  const failedIds: string[] = [];
  const updated: LegacyRecord[] = [];

  for (const rec of records) {
    if (rec.cryptoVersion === 2 && rec.gcmEnvelope) {
      skippedCount++;
      updated.push(rec);
      continue;
    }
    if (migratedCount >= maxToProcess) {
      updated.push(rec);
      continue;
    }
    if (!rec.legacyCiphertext) {
      failedIds.push(rec.id);
      updated.push(rec);
      continue;
    }
    try {
      const plaintext = crypto.decryptStringStrict(
        rec.legacyCiphertext,
        legacyKeyBase64
      );
      const env = crypto.encryptFileGCM(
        utf8Enc.encode(plaintext),
        rootDEKBase64
      );
      migratedCount++;
      updated.push({
        id: rec.id,
        cryptoVersion: 2,
        gcmEnvelope: { ...env.toMap(), v: 2 },
        migratedAt: new Date().toISOString(),
      });
    } catch {
      failedIds.push(rec.id);
      updated.push(rec);
    }
  }

  return {
    migratedCount,
    skippedCount,
    failedIds,
    records: updated,
  };
}

export function decryptMigratedRecord(
  rec: LegacyRecord,
  rootDEKBase64: string
): string {
  if (rec.cryptoVersion !== 2 || !rec.gcmEnvelope) {
    throw new Error('Record is not migrated to v2 GCM format.');
  }
  const env = GCMEnvelope.fromMap(rec.gcmEnvelope);
  const plainBytes = crypto.decryptFileGCM(
    env.ciphertext,
    rootDEKBase64,
    env.ivBase64
  );
  return utf8Dec.decode(plainBytes);
}
