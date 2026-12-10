const assert = require('assert');
const { CryptoService } = require('../.test-dist/services/cryptoService');
const { createUserKeyBundle } = require('../.test-dist/services/userKeyMigrationService');
const {
  PersistentExpoFileStorageAdapter,
  decryptVaultFileForNominee,
  prepareAndUploadEncryptedFile,
} = require('../.test-dist/services/vaultService');
const {
  computeEffectiveDeadline,
  evaluateNomineeEligibility,
} = require('../.test-dist/services/emergencyNomineeService');

async function run() {
  const cs = new CryptoService();

  // 1. Deadline consistency & fail-closed behavior
  const past = new Date(Date.now() - 2 * 3600 * 1000);
  const future = new Date(Date.now() + 2 * 3600 * 1000);

  assert(
    computeEffectiveDeadline({
      emergencyEnabled: true,
      emergencyResetAt: past,
      emergencyDurationHours: 1,
    }) instanceof Date,
    'Valid resetAt + duration must compute deadline'
  );

  assert.strictEqual(
    computeEffectiveDeadline({
      emergencyEnabled: true,
      emergencyResetAt: past,
      emergencyDurationHours: 1,
      emergencyDeadline: past,
    }),
    null,
    'Conflicting legacy and new deadline fields must fail closed'
  );

  assert.strictEqual(
    computeEffectiveDeadline({
      emergencyEnabled: true,
      emergencyResetAt: past,
      emergencyDurationHours: -5,
    }),
    null,
    'Invalid duration must fail closed'
  );

  // 2. Nominee eligibility enforcement
  const validNom = { email: 'nom@test.com', uid: 'nomUid1' };
  const expiredInfo = { emergencyEnabled: true, emergencyResetAt: past, emergencyDurationHours: 1 };
  const activeInfo = { emergencyEnabled: true, emergencyResetAt: future, emergencyDurationHours: 72 };

  assert.strictEqual(
    evaluateNomineeEligibility({
      emailVerified: false,
      nomineeUid: 'nomUid1',
      nomineeDoc: validNom,
      publicMetaInfo: expiredInfo,
    }).allowed,
    false,
    'Unverified email must be denied'
  );

  assert.strictEqual(
    evaluateNomineeEligibility({
      emailVerified: true,
      nomineeUid: 'nomUid1',
      nomineeDoc: validNom,
      publicMetaInfo: activeInfo,
    }).allowed,
    false,
    'Premature access before deadline must be denied'
  );

  assert.strictEqual(
    evaluateNomineeEligibility({
      emailVerified: true,
      nomineeUid: 'nomUid1',
      nomineeDoc: { ...validNom, migratedToCanonical: true },
      publicMetaInfo: expiredInfo,
    }).allowed,
    false,
    'Migrated/revoked nominee must be denied'
  );

  assert.strictEqual(
    evaluateNomineeEligibility({
      emailVerified: true,
      nomineeUid: 'otherUid',
      nomineeDoc: validNom,
      publicMetaInfo: expiredInfo,
    }).allowed,
    false,
    'Mismatched UID must be denied'
  );

  assert.strictEqual(
    evaluateNomineeEligibility({
      emailVerified: true,
      nomineeUid: 'nomUid1',
      nomineeDoc: validNom,
      publicMetaInfo: expiredInfo,
    }).allowed,
    true,
    'Verified active nominee after expired deadline must be allowed'
  );

  // 3. Persistent storage adapter + nominee Offline Access Key decryption + tamper detection
  const storage = new PersistentExpoFileStorageAdapter();
  const { rootDEKBase64 } = await createUserKeyBundle('OwnerPass!23', 'rec phrase');
  const offlineKey = cs.generateOfflineNomineeKey();
  let capturedRecord = null;

  await prepareAndUploadEncryptedFile({
    uid: 'owner_4',
    item: {
      localId: 'inh_1',
      fileName: 'inheritance.txt',
      fileType: 'text/plain',
      bytes: Buffer.from('INHERITED_SECRET_CONTENT'),
    },
    category: 'Legal',
    ownerRootDEKBase64: rootDEKBase64,
    isInheritable: true,
    nomineeOfflineKey: offlineKey,
    storage,
    writeRecord: async (rec) => {
      capturedRecord = { id: 'inh_doc_1', ...rec };
      return 'inh_doc_1';
    },
  });

  const dec = await decryptVaultFileForNominee({
    record: capturedRecord,
    nomineeOfflineKey: offlineKey,
    storage,
  });
  assert.strictEqual(Buffer.from(dec).toString('utf8'), 'INHERITED_SECRET_CONTENT');

  await assert.rejects(() =>
    decryptVaultFileForNominee({
      record: capturedRecord,
      nomineeOfflineKey: 'WrongOfflineKey!',
      storage,
    })
  );

  // Tamper wrapped DEK
  const tamperedRec = { ...capturedRecord, nomineeWrappedDEK: 'AAAA' + capturedRecord.nomineeWrappedDEK.slice(4) };
  await assert.rejects(() =>
    decryptVaultFileForNominee({
      record: tamperedRec,
      nomineeOfflineKey: offlineKey,
      storage,
    })
  );

  // 4. Binary integrity check across PersistentExpoFileStorageAdapter (0x00..0xFF)
  const binaryPayload = Uint8Array.from({ length: 256 }, (_, i) => i);
  const binUpload = await storage.uploadEncryptedBytes('bin_1', binaryPayload, 'raw.bin');
  const binRead = await storage.downloadEncryptedBytes(binUpload.downloadUrl);
  assert.deepStrictEqual(binRead, binaryPayload, 'Binary bytes must roundtrip identically');

  console.log('✅ Expo Phase 4 nominee management, emergency deadline, and inheritance decryption tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
