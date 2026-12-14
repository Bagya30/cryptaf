const { readFileSync, writeFileSync } = require('node:fs');
const assert = require('assert');
const { CryptoService } = require('../.test-dist/services/cryptoService');
const {
  createUserKeyBundle,
  unwrapRootDEKWithPassword,
  unwrapRootDEKWithRecovery,
} = require('../.test-dist/services/userKeyMigrationService');
const {
  SyntheticMemoryStorageAdapter,
  decryptVaultFileForNominee,
  decryptVaultFileForOwner,
  executeBatchEncryptedUpload,
} = require('../.test-dist/services/vaultService');

async function run() {
  const cs = new CryptoService();

  // 1. PBKDF2 v2 (100,000 iterations) consistency & DEK wrapping/recovery
  const k1 = await cs.deriveKeyV2('VaultPassV2!', 'SaltV2_123456', 100_000);
  const k2 = await cs.deriveKeyV2('VaultPassV2!', 'SaltV2_123456', 100_000);
  assert.strictEqual(k1, k2, 'PBKDF2 v2 must be deterministic');
  assert.strictEqual(Buffer.from(k1, 'base64').length, 32, 'PBKDF2 v2 key must be 32 bytes');

  const recovery = 'anchor shield vault cipher token legacy';
  const { bundle, rootDEKBase64 } = await createUserKeyBundle('VaultPassV2!', recovery);
  assert.strictEqual(await unwrapRootDEKWithPassword(bundle, 'VaultPassV2!'), rootDEKBase64);
  assert.strictEqual(await unwrapRootDEKWithRecovery(bundle, recovery), rootDEKBase64);

  // 2. Owner + Nominee encrypted upload & decryption roundtrip via synthetic storage
  const storage = new SyntheticMemoryStorageAdapter();
  const storedRecords = new Map();
  let batchKey = cs.generateOfflineNomineeKey();

  const items = [
    { localId: 'f1', fileName: 'passport.txt', fileType: 'text/plain', bytes: Buffer.from('PASSPORT_DATA') },
    { localId: 'f2', fileName: 'will.txt', fileType: 'text/plain', bytes: Buffer.from('WILL_DATA') },
  ];

  // Simulate partial batch failure: f1 succeeds, f2 fails with uncertain timeout
  let writeCount = 0;
  const partialOutcome = await executeBatchEncryptedUpload({
    uid: 'user_3b',
    items,
    alreadySucceededIds: new Set(),
    category: 'Legal',
    ownerRootDEKBase64: rootDEKBase64,
    isInheritable: true,
    nomineeOfflineKey: batchKey,
    storage,
    writeRecord: async (rec) => {
      writeCount++;
      if (writeCount === 2) {
        const err = new Error('Network timeout');
        err.code = 'deadline-exceeded';
        throw err;
      }
      const id = `doc_${writeCount}`;
      storedRecords.set(id, { id, ...rec });
      return id;
    },
  });

  assert.deepStrictEqual(partialOutcome.succeededIds, ['f1']);
  assert.deepStrictEqual(partialOutcome.uncertainIds, ['f2']);
  assert.deepStrictEqual(partialOutcome.definiteFailedIds, []);
  assert.deepStrictEqual(partialOutcome.failures, [{
    itemNumber: 2, message: 'Firestore finalization: The metadata write could not be confirmed.',
  }]);
  const blockedRetry = await executeBatchEncryptedUpload({
    uid: 'user_3b', items,
    alreadySucceededIds: new Set(partialOutcome.succeededIds),
    alreadyUncertainIds: new Set(partialOutcome.uncertainIds),
    category: 'Legal', ownerRootDEKBase64: rootDEKBase64, isInheritable: false, storage,
    writeRecord: async () => { writeCount++; throw Error('Unexpected retry'); },
  });
  assert.deepStrictEqual(blockedRetry.uncertainIds, ['f2']);
  assert.deepStrictEqual(blockedRetry.succeededIds, ['f1']);
  assert.equal(writeCount, 2);


  // Retry remaining f2 with same batchKey (f1 is skipped)
  const retryOutcome = await executeBatchEncryptedUpload({
    uid: 'user_3b',
    items,
    alreadySucceededIds: new Set(partialOutcome.succeededIds),
    category: 'Legal',
    ownerRootDEKBase64: rootDEKBase64,
    isInheritable: true,
    nomineeOfflineKey: batchKey,
    storage,
    writeRecord: async (rec) => {
      const id = 'doc_2';
      storedRecords.set(id, { id, ...rec });
      return id;
    },
  });
  assert.deepStrictEqual(retryOutcome.succeededIds, ['f1', 'f2']);

  const passwordStorage = new SyntheticMemoryStorageAdapter();
  passwordStorage.supportsPasswordUploads = true;
  let passwordRecord;
  const uploadPassword = 'review-file-passphrase!';
  const passwordBatch = await executeBatchEncryptedUpload({
    uid: 'user_3b', items: [items[0]], alreadySucceededIds: new Set(),
    category: 'Legal', uploadPassword, isInheritable: false, storage: passwordStorage,
    writeRecord: async record => { passwordRecord = record; return 'password-file'; },
  });
  assert.deepStrictEqual(passwordBatch.succeededIds, ['f1']);
  assert.equal(passwordRecord.ownerKeyMode, 'password-v1');
  assert.equal(Buffer.from(passwordRecord.ownerPasswordSalt, 'base64').length, 16);
  assert(!JSON.stringify(passwordRecord).includes(uploadPassword));
  const openPasswordFile = (record, legacyVaultPassword) => decryptVaultFileForOwner({
    record, legacyVaultPassword, storage: passwordStorage,
  });
  assert.equal(Buffer.from(await openPasswordFile(passwordRecord, uploadPassword)).toString(), 'PASSPORT_DATA');
  await assert.rejects(openPasswordFile(passwordRecord, 'wrong-file-passphrase'));
  await assert.rejects(openPasswordFile({ ...passwordRecord, ownerKeyMode: 'unknown' }, uploadPassword));
  await assert.rejects(openPasswordFile({ ...passwordRecord, ownerPasswordSalt: undefined }, uploadPassword));

  if (process.env.CRYPTAF_EXPO_PASSWORD_FIXTURE_OUT) {
    writeFileSync(process.env.CRYPTAF_EXPO_PASSWORD_FIXTURE_OUT, JSON.stringify({
      record: passwordRecord, password: uploadPassword,
      ciphertext: Buffer.from(await passwordStorage.downloadEncryptedBytes(passwordRecord.downloadUrl)).toString('base64'),
      plaintext: items[0].bytes.toString('base64'),
    }));
  }
  if (process.env.CRYPTAF_FLUTTER_PASSWORD_FIXTURE_IN) {
    const fixture = JSON.parse(readFileSync(process.env.CRYPTAF_FLUTTER_PASSWORD_FIXTURE_IN, 'utf8'));
    const storage = { downloadEncryptedBytes: async () => Buffer.from(fixture.ciphertext, 'base64') };
    const plain = await decryptVaultFileForOwner({
      record: fixture.record, legacyVaultPassword: fixture.password, storage,
    });
    assert.equal(Buffer.from(plain).toString('base64'), fixture.plaintext);
    assert.equal(Buffer.from(await decryptVaultFileForNominee({
      record: fixture.record, nomineeOfflineKey: fixture.nomineeKey, storage,
    })).toString('base64'), fixture.plaintext);
    console.log('Expo opened Flutter password and nominee envelopes.');
  }

  // Verify owner decryption
  const doc1 = storedRecords.get('doc_1');
  const ownerPlain = await decryptVaultFileForOwner({
    record: doc1,
    ownerRootDEKBase64: rootDEKBase64,
    storage,
  });
  assert.strictEqual(Buffer.from(ownerPlain).toString('utf8'), 'PASSPORT_DATA');

  assert.equal(doc1.schemaVersion, 2);
  await assert.rejects(() => decryptVaultFileForOwner({
    record: doc1, ownerRootDEKBase64: cs.generateDEK(), legacyVaultPassword: 'fixture', storage,
  }));
  await assert.rejects(() => decryptVaultFileForOwner({
    record: { ...doc1, ownerWrapIv: 'invalid' }, ownerRootDEKBase64: rootDEKBase64, storage,
  }));
  await assert.rejects(() => decryptVaultFileForOwner({
    record: { ...doc1, isEncrypted: false }, ownerRootDEKBase64: rootDEKBase64, storage,
  }));
  const ownerCiphertext = await storage.downloadEncryptedBytes(doc1.downloadUrl);
  const tampered = Uint8Array.from(ownerCiphertext);
  tampered[0] ^= 1;
  await assert.rejects(() => decryptVaultFileForOwner({
    record: doc1, ownerRootDEKBase64: rootDEKBase64,
    storage: { downloadEncryptedBytes: async () => tampered },
  }));

  if (process.env.CRYPTAF_EXPO_FILE_FIXTURE_OUT) {
    writeFileSync(process.env.CRYPTAF_EXPO_FILE_FIXTURE_OUT, JSON.stringify({
      record: doc1, ciphertext: Buffer.from(ownerCiphertext).toString('base64'),
      rootKey: rootDEKBase64, nomineeKey: batchKey, plaintext: items[0].bytes.toString('base64'),
    }));
  }
  if (process.env.CRYPTAF_FLUTTER_FILE_FIXTURE_IN) {
    const fixture = JSON.parse(readFileSync(process.env.CRYPTAF_FLUTTER_FILE_FIXTURE_IN, 'utf8'));
    const bridgeStorage = { downloadEncryptedBytes: async () => Buffer.from(fixture.ciphertext, 'base64') };
    const expected = Buffer.from(fixture.plaintext, 'base64');
    assert.deepStrictEqual(Buffer.from(await decryptVaultFileForOwner({
      record: fixture.record, ownerRootDEKBase64: fixture.rootKey, storage: bridgeStorage,
    })), expected);
    assert.deepStrictEqual(Buffer.from(await decryptVaultFileForNominee({
      record: fixture.record, nomineeOfflineKey: fixture.nomineeKey, storage: bridgeStorage,
    })), expected);
    console.log('Expo opened file and nominee envelopes from the actual Flutter writer.');
  }

  // Verify nominee Offline Access Key decryption
  const nomineePlain = await decryptVaultFileForNominee({
    record: doc1,
    nomineeOfflineKey: batchKey,
    storage,
  });
  assert.strictEqual(Buffer.from(nomineePlain).toString('utf8'), 'PASSPORT_DATA');

  // 3. GCM fail-closed: wrong key must fail, never fall back to CBC
  await assert.rejects(() =>
    decryptVaultFileForNominee({
      record: doc1,
      nomineeOfflineKey: 'WrongKey99!',
      storage,
    })
  );

  // Use the actual Flutter Firestore map and its legacy KDF/DEK encoding.
  const legacySalt = cs.generateSalt();
  const legacyDEK = cs.generateDEK();
  const legacyBlob = cs.encryptFileGCM(Buffer.from('FLUTTER_INHERITABLE'), legacyDEK);
  const legacyWrap = cs.encryptFileGCM(
    Buffer.from(legacyDEK, 'utf8'), cs.deriveKey(batchKey, legacySalt), undefined, legacySalt
  );
  const legacyAsset = await storage.uploadEncryptedBytes('flutter-f1', legacyBlob.ciphertext, 'fixture.enc');
  const flutterRecord = {
    name: 'flutter-fixture', encrypted: true, isInheritable: true,
    iv: legacyBlob.ivBase64, salt: legacySalt, downloadUrl: legacyAsset.downloadUrl,
    nomineeWrappedDEK: { ...legacyWrap.toMap(), v: 1 },
  };
  const originalPassword = 'Fixture original password';
  const originalKey = cs.deriveKey(originalPassword, legacySalt);
  flutterRecord.ownerWrappedDEK = cs.encryptFileGCM(
    Buffer.from(legacyDEK), originalKey, undefined, legacySalt
  ).toMap();
  assert.equal(Buffer.from(await decryptVaultFileForOwner({
    record: flutterRecord, legacyVaultPassword: originalPassword, storage,
  })).toString(), 'FLUTTER_INHERITABLE');
  await assert.rejects(() => decryptVaultFileForOwner({
    record: flutterRecord, ownerRootDEKBase64: rootDEKBase64, storage,
  }));
  const legacyCbc = cs.encryptFile(Buffer.from('LEGACY_OWNER_CBC'), originalKey);
  const legacyCbcAsset = await storage.uploadEncryptedBytes('flutter-cbc', legacyCbc.encryptedBytes, 'cbc.enc');
  assert.equal(Buffer.from(await decryptVaultFileForOwner({
    record: { encrypted: true, iv: legacyCbc.iv, salt: legacySalt, downloadUrl: legacyCbcAsset.downloadUrl },
    legacyVaultPassword: originalPassword, storage,
  })).toString(), 'LEGACY_OWNER_CBC');
  assert.equal(Buffer.from(await decryptVaultFileForNominee({
    record: flutterRecord, nomineeOfflineKey: batchKey, storage,
  })).toString(), 'FLUTTER_INHERITABLE');
  await assert.rejects(() => decryptVaultFileForNominee({
    record: { ...flutterRecord, deleted: true }, nomineeOfflineKey: batchKey, storage,
  }));
  await assert.rejects(() => decryptVaultFileForNominee({
    record: { ...flutterRecord, encryptionVersion: 9 }, nomineeOfflineKey: batchKey, storage,
  }));
  await assert.rejects(() => decryptVaultFileForNominee({
    record: flutterRecord, nomineeOfflineKey: 'WrongKey99!', storage,
  }));

  // 4. Inheritable upload without nominee key must fail closed before storage upload
  const failOutcome = await executeBatchEncryptedUpload({
    uid: 'user_3b',
    items: [items[0]],
    alreadySucceededIds: new Set(),
    category: 'Documents',
    ownerRootDEKBase64: rootDEKBase64,
    isInheritable: true,
    nomineeOfflineKey: '',
    storage,
    writeRecord: async () => 'never',
  });
  assert.deepStrictEqual(failOutcome.definiteFailedIds.length + failOutcome.uncertainIds.length, 1);

  console.log('✅ Expo Phase 3B vault upload, DEK wrap, partial-retry, and nominee decryption tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
