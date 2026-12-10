const assert = require('assert');
const {
  CryptoService,
  GCMEnvelope,
  base64ToBytes,
  bytesToBase64,
} = require('../.test-dist/services/cryptoService');
const {
  createUserKeyBundle,
  decryptMigratedRecord,
  migrateLegacyRecordsBatch,
  rewrapRootDEKForPasswordChange,
  unwrapRootDEKWithPassword,
  unwrapRootDEKWithRecovery,
} = require('../.test-dist/services/userKeyMigrationService');

async function run() {
  const cs = new CryptoService();

  // 1. Cross-platform golden vector parity with Flutter CryptoService
  const expectedKey = 'thTnBo1Wc8b+M5BMvUZMNBVcolYvWkNPQ5x6zWyDIpo=';
  const cbcIv = 'BwcHBwcHBwcHBwcHBwcHBw==';
  const expectedCbcCt = 'KTQ7WITNtHJFxAKOIurnh/KfKdXyoJAwA6XhwoXCuXU=';
  const gcmIv = 'CQkJCQkJCQkJCQkJ';
  const expectedGcmCt = 'sh2Le1+uefWaNEaPL+RBJR0cn0D9MBCT7CavV+K7VVC44Xf4YQ==';

  const derived = cs.deriveKey('CryptafVectorPass!', 'CryptafSalt12345');
  assert.strictEqual(derived, expectedKey, 'PBKDF2 v1 must match Flutter byte-for-byte');

  const decCbc = cs.decryptFile(base64ToBytes(expectedCbcCt), derived, cbcIv);
  assert.strictEqual(Buffer.from(decCbc).toString('utf8'), 'Cryptaf Golden Vector');

  const decGcm = cs.decryptFileGCM(base64ToBytes(expectedGcmCt), derived, gcmIv);
  assert.strictEqual(Buffer.from(decGcm).toString('utf8'), 'Cryptaf Golden Vector');

  // 2. Wrong password / wrong key fails closed
  const wrongKey = cs.deriveKey('WrongPassword!', 'CryptafSalt12345');
  assert.throws(() => cs.decryptFileGCM(base64ToBytes(expectedGcmCt), wrongKey, gcmIv));

  // 3. Tampered ciphertext & malformed metadata fail closed
  const tampered = base64ToBytes(expectedGcmCt);
  tampered[0] ^= 0xff;
  assert.throws(() => cs.decryptFileGCM(tampered, derived, gcmIv));
  assert.throws(() => cs.decryptFileGCM(base64ToBytes(expectedGcmCt), derived, ''));
  assert.throws(() => cs.decryptFileGCM(base64ToBytes(expectedGcmCt), derived, cbcIv)); // 16-byte IV rejected for GCM
  assert.throws(() => cs.decryptFileGCM(new Uint8Array(8), derived, gcmIv)); // <16 byte ciphertext rejected

  // 4. Nonce & salt uniqueness across 100 encryptions
  const dek = cs.generateDEK();
  const nonces = new Set();
  const salts = new Set();
  for (let i = 0; i < 100; i++) {
    const env = cs.encryptFileGCM(Buffer.from('payload'), dek);
    nonces.add(env.ivBase64);
    salts.add(cs.generateSalt());
  }
  assert.strictEqual(nonces.size, 100, 'All 100 GCM nonces must be unique');
  assert.strictEqual(salts.size, 100, 'All 100 salts must be unique');

  // 5. Per-user root DEK wrapping, password change rewrap, and recovery
  const recoveryPhrase = 'alpha bravo charlie delta echo foxtrot';
  const { bundle, rootDEKBase64 } = await createUserKeyBundle('MasterPass!23', recoveryPhrase);
  const unwrappedPw = await unwrapRootDEKWithPassword(bundle, 'MasterPass!23');
  assert.strictEqual(unwrappedPw, rootDEKBase64);
  const unwrappedRec = await unwrapRootDEKWithRecovery(bundle, recoveryPhrase);
  assert.strictEqual(unwrappedRec, rootDEKBase64);

  const rewrapped = await rewrapRootDEKForPasswordChange(bundle, 'MasterPass!23', 'NewMasterPass!99');
  assert.strictEqual(await unwrapRootDEKWithPassword(rewrapped, 'NewMasterPass!99'), rootDEKBase64);
  await assert.rejects(() => unwrapRootDEKWithPassword(rewrapped, 'MasterPass!23'));

  // 6. Resumable, idempotent migration of synthetic legacy records
  const legacyKey = cs.generateDEK();
  const records = [
    { id: 'rec1', legacyCiphertext: cs.encryptString('note-one', legacyKey) },
    { id: 'rec2', legacyCiphertext: cs.encryptString('note-two', legacyKey) },
    { id: 'rec3', legacyCiphertext: cs.encryptString('note-three', legacyKey) },
  ];

  const batch1 = migrateLegacyRecordsBatch(records, legacyKey, rootDEKBase64, 2);
  assert.strictEqual(batch1.migratedCount, 2);
  assert.strictEqual(batch1.skippedCount, 0);
  assert.strictEqual(decryptMigratedRecord(batch1.records[0], rootDEKBase64), 'note-one');

  // Resume remaining 1 record
  const batch2 = migrateLegacyRecordsBatch(batch1.records, legacyKey, rootDEKBase64, 5);
  assert.strictEqual(batch2.migratedCount, 1);
  assert.strictEqual(batch2.skippedCount, 2);
  assert.strictEqual(decryptMigratedRecord(batch2.records[2], rootDEKBase64), 'note-three');

  // Idempotent re-run
  const batch3 = migrateLegacyRecordsBatch(batch2.records, legacyKey, rootDEKBase64);
  assert.strictEqual(batch3.migratedCount, 0);
  assert.strictEqual(batch3.skippedCount, 3);

  // 7. Benchmark PBKDF2 100k + AES-256-GCM 1MB
  const t0 = Date.now();
  await cs.deriveKeyV2('BenchmarkPass!', 'BenchmarkSalt');
  const pbkdfMs = Date.now() - t0;
  const oneMb = new Uint8Array(1024 * 1024);
  const t1 = Date.now();
  const gcm1Mb = cs.encryptFileGCM(oneMb, dek);
  const dec1Mb = cs.decryptFileGCM(gcm1Mb.ciphertext, dek, gcm1Mb.ivBase64);
  const gcmMs = Date.now() - t1;
  assert.strictEqual(dec1Mb.length, oneMb.length);

  console.log(`✅ Expo Phase 3A crypto, golden-vector, and migration tests passed! (PBKDF2 100k: ${pbkdfMs}ms, 1MB GCM roundtrip: ${gcmMs}ms)`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
