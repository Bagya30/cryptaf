const assert = require('assert');
const { createUserKeyBundle } = require('../.test-dist/services/userKeyMigrationService');
const {
  calculateSecurityScore,
  decryptFieldV2,
  encryptFieldV2,
  exportEncryptedBackup,
  getSecurityRecommendations,
  restoreEncryptedBackup,
} = require('../.test-dist/services/personalSecurityService');
const { CloudinaryStorageAdapter } = require('../.test-dist/services/cloudinaryService');

const {
  activityTime, dateOnly, expiryDay, firstText, plainWill, readWillDelta, selectWill, willRecordRevision,
} = require('../.test-dist/services/personalRecordSchema');

async function checkPersonalFirestoreWrites(root) {
  const Module = require('node:module');
  const servicePath = require.resolve('../.test-dist/services/personalSecurityService');
  const originalService = require.cache[servicePath];
  const load = Module._load;
  const records = new Map();
  const added = [];
  let hasPendingWrites = false;
  const stamp = Symbol('server timestamp');
  const snapshot = (path) => ({
    exists: () => records.has(path),
    data: () => records.get(path),
    metadata: { hasPendingWrites },
  });
  const firestore = {
    doc: (_db, ...segments) => segments.join('/'),
    collection: (_db, ...segments) => segments.join('/'),
    getDocFromServer: async (path) => snapshot(path),
    runTransaction: async (_db, fn) => fn({
      get: async (path) => snapshot(path),
      set: (path, value) => records.set(path, value),
      update: (path, value) => records.set(path, { ...records.get(path), ...value }),
    }),
    addDoc: async (path, data) => {
      added.push({ path, data });
      return { id: 'fixture-id' };
    },
    serverTimestamp: () => stamp,
    Timestamp: { fromDate: (date) => ({ toDate: () => date }) },
  };
  let service;
  try {
    delete require.cache[servicePath];
    Module._load = function(request, parent, isMain) {
      if (parent?.filename === servicePath) {
        if (request === 'firebase/firestore') return firestore;
        if (request === '../config/firebase') return { getFirebaseServices: () => ({ db: {} }) };
      }
      return load.call(this, request, parent, isMain);
    };
    service = require(servicePath);
  } finally {
    Module._load = load;
    require.cache[servicePath] = originalService;
  }

  const primary = 'users/fixture/digital_will/user_will';
  const legacy = 'users/fixture/digital_will/main';
  const historical = {
    cryptoVersion: 2,
    encryptedContent: encryptFieldV2('Legacy will', root),
    updatedAt: 'original timestamp',
  };
  records.set(legacy, historical);
  hasPendingWrites = true;
  await assert.rejects(service.fetchDigitalWill('fixture', root), /syncing/i);
  hasPendingWrites = false;
  const initial = await service.fetchDigitalWill('fixture', root);
  assert.strictEqual(initial.content.text, 'Legacy will');
  assert.strictEqual(records.size, 1);

  const firstSave = await service.saveDigitalWill('fixture', root, 'New will', initial);
  assert.strictEqual(records.get(primary).schemaVersion, 2);
  assert.strictEqual(records.get(legacy), historical);
  assert.deepStrictEqual((await service.fetchDigitalWill('fixture', root)).content.operations,
    [{ insert: 'New will\n' }]);

  await assert.rejects(service.saveDigitalWill('fixture', root, 'Stale edit', initial), /changed/i);
  records.set(legacy, { ...historical, encryptedContent: encryptFieldV2('Concurrent old client edit', root) });
  await assert.rejects(service.saveDigitalWill('fixture', root, 'Stale edit', firstSave), /changed/i);
  await assert.rejects(service.fetchDigitalWill('fixture', root), /two different/i);
  assert.strictEqual(decryptFieldV2(records.get(primary).encryptedContent, root), '[{"insert":"New will\\n"}]');

  await service.addPasswordEntry('fixture', root, {
    title: ' Fixture site ', username: ' fixture-user ', password: 'secret with space ',
  });
  await service.addExpiryDoc('fixture', {
    docName: 'Fixture passport', category: 'Travel', expiryDateIso: '2028-02-29',
  });
  await service.logVaultActivity('fixture', 'password_added', 'Added fixture');
  assert.strictEqual(added[0].data.website, 'Fixture site');
  assert.strictEqual(added[0].data.createdAt, stamp);
  assert.strictEqual(decryptFieldV2(added[0].data.encryptedPassword, root), 'secret with space ');
  assert.strictEqual(added[1].data.expiryDate.toDate().toISOString(), '2028-02-29T00:00:00.000Z');
  assert.strictEqual(added[1].data.title, 'Fixture passport');
  assert.strictEqual(added[1].data.alertSent, false);
  assert.deepStrictEqual(added[2].data, {
    schemaVersion: 2, type: 'password_added', details: 'Added fixture', timestamp: stamp,
  });
  assert(added.every(({ data }) => data.schemaVersion === 2));
}

async function run() {
  // 1. Per-user Root DEK encryption for Passwords / Secure Notes / Digital Will
  const { rootDEKBase64 } = await createUserKeyBundle('UserPass!99', 'recovery words');
  const { rootDEKBase64: otherDEK } = await createUserKeyBundle('OtherPass!99', 'other words');

  const encSecret = encryptFieldV2('SuperSecretBankPassword!', rootDEKBase64);
  assert.strictEqual(encSecret.v, 2);
  assert.strictEqual(decryptFieldV2(encSecret, rootDEKBase64), 'SuperSecretBankPassword!');

  // Wrong user key & tampered ciphertext fail closed
  assert.throws(() => decryptFieldV2(encSecret, otherDEK));
  const tampered = { ...encSecret, ciphertext: 'AAAA' + encSecret.ciphertext.slice(4) };
  assert.throws(() => decryptFieldV2(tampered, rootDEKBase64));

  const legacyWill = plainWill('Arrange my archive \uD83D\uDCDA\n');
  const plainDelta = readWillDelta(JSON.stringify(legacyWill.operations));
  const richOperations = [
    { insert: 'Arrange my archive', attributes: { bold: true } },
    { insert: { image: 'fixture-image-reference' } },
    { insert: '\n', attributes: { header: 2 } },
  ];
  const storedWill = {
    cryptoVersion: 2,
    encryptedContent: encryptFieldV2(JSON.stringify(richOperations), rootDEKBase64),
  };
  const richWill = readWillDelta(decryptFieldV2(storedWill.encryptedContent, rootDEKBase64));
  assert.deepStrictEqual(richWill.operations, richOperations);
  assert.strictEqual(richWill.formatted, true);
  const revision = { canonical: willRecordRevision(storedWill), legacy: 'fixture-revision' };
  assert.strictEqual(selectWill(plainDelta, legacyWill, revision, null), plainDelta);
  assert.throws(() => selectWill(richWill, legacyWill, revision, null), /two different/i);
  assert.strictEqual(selectWill(richWill, legacyWill, revision, revision.legacy), richWill);
  assert.strictEqual(selectWill(undefined, legacyWill, revision, null), legacyWill);
  assert.throws(() => readWillDelta('[{"delete":1}]'));
  assert.throws(() => willRecordRevision({ contentEncrypted: 'legacy-ciphertext' }), /flutter/i);
  assert.notStrictEqual(willRecordRevision({
    ...storedWill, encryptedContent: { ...storedWill.encryptedContent, ciphertext: 'changed' },
  }), revision.canonical);

  const timestamp = { toDate: () => new Date(2028, 1, 29) };
  assert.strictEqual(firstText('', 'Previous Expo title'), 'Previous Expo title');
  assert.strictEqual(firstText('Flutter website', 'Previous Expo title'), 'Flutter website');
  assert.strictEqual(expiryDay({ expiryDate: timestamp }), '2028-02-29');
  assert.strictEqual(expiryDay({ expiryDateIso: '2028-03-01', expiryDate: timestamp }), '2028-03-01');
  assert.strictEqual(dateOnly('2027-02-29'), undefined);
  assert.strictEqual(activityTime({ timestamp }), timestamp.toDate().toISOString());
  assert.strictEqual(activityTime({ timestampIso: '2028-02-28T12:00:00Z', createdAt: timestamp }),
    '2028-02-28T12:00:00.000Z');
  assert.strictEqual(activityTime({ timestampIso: 'invalid', createdAt: timestamp }),
    timestamp.toDate().toISOString());

  await checkPersonalFirestoreWrites(rootDEKBase64);

  // 2. SecurityScoreHelper exact parity
  assert.strictEqual(
    calculateSecurityScore({ has2FA: false, hasEmergencyProtocol: false, nomineeCount: 0, fileCount: 0 }),
    50
  );
  assert.strictEqual(
    calculateSecurityScore({ has2FA: true, hasEmergencyProtocol: true, nomineeCount: 1, fileCount: 2 }),
    100
  );
  assert.strictEqual(
    getSecurityRecommendations({ has2FA: true, hasEmergencyProtocol: true, nomineeCount: 1, fileCount: 2 })[0],
    'Your vault is fully optimized and secure!'
  );

  // 3. Encrypted Backup & Restore
  const backup = await exportEncryptedBackup({ notesCount: 3, will: 'My Will' }, 'BackupStrongPass!');
  const restored = await restoreEncryptedBackup(backup, 'BackupStrongPass!');
  assert.strictEqual(restored.notesCount, 3);
  assert.strictEqual(restored.will, 'My Will');

  await assert.rejects(() => restoreEncryptedBackup(backup, 'WrongBackupPass!'));
  const tamperedBackup = {
    ...backup,
    envelope: { ...backup.envelope, ciphertext: 'AAAA' + backup.envelope.ciphertext.slice(4) },
  };
  await assert.rejects(() => restoreEncryptedBackup(tamperedBackup, 'BackupStrongPass!'));

  const { generateStrongPassword } = require('../.test-dist/services/passwordGenerator');
  const digits = { length: 3, upper: false, lower: false, digits: true, symbols: false };
  const batches = [Uint8Array.of(255, 11, 10), Uint8Array.of(29)];
  assert.equal(generateStrongPassword(digits, () => batches.shift()), '109');
  assert.match(generateStrongPassword({ ...digits, length: 32 }), /^[0-9]{32}$/);
  assert.throws(() => generateStrongPassword(digits, () => { throw Error('Secure RNG unavailable'); }),
    /Secure RNG unavailable/);

  // 4. CloudinaryStorageAdapter upload/download (mocked fetch, no API secret)
  let capturedUrl = '';
  let capturedPublicId = '';
  let downloadOptions;
  let downloadResponse;
  let cloudRequests = 0;
  const mockBytes = Uint8Array.from([1, 2, 3, 4, 5]);
  const cloud = new CloudinaryStorageAdapter({
    cloudName: 'demo-cloud',
    uploadPreset: 'cryptaf_vault',
    fetchImpl: async (url, opts) => {
      cloudRequests++;
      if (opts && opts.method === 'POST') {
        capturedPublicId = opts.body.get('public_id');
        capturedUrl = String(url);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            secure_url: 'https://res.cloudinary.com/demo-cloud/raw/upload/v1/f1.enc',
            public_id: 'f1',
          }),
        };
      }
      downloadOptions = opts;
      return downloadResponse || new Response(mockBytes);
    },
  });

  const up = await cloud.uploadEncryptedBytes('f1', mockBytes, 'test.pdf');
  assert.strictEqual(capturedUrl, 'https://api.cloudinary.com/v1_1/demo-cloud/raw/upload');
  const dl = await cloud.downloadEncryptedBytes(up.downloadUrl);
  assert.deepStrictEqual(dl, mockBytes);


  await cloud.uploadEncryptedBytes('localId_contains_private_filename', mockBytes, 'private_filename.pdf');
  assert.doesNotMatch(capturedPublicId, /private_filename|localId/);
  assert.strictEqual(downloadOptions.redirect, 'error');
  const previousRequests = cloudRequests;
  await assert.rejects(() => cloud.downloadEncryptedBytes('https://example.test/download'), /Cloudinary/);
  await assert.rejects(() => cloud.downloadEncryptedBytes('https://res.cloudinary.com/other/raw/upload/file'), /Cloudinary/);
  assert.strictEqual(cloudRequests, previousRequests);
  downloadResponse = new Response(mockBytes, { headers: { 'Content-Length': String(26 * 1024 * 1024) } });
  await assert.rejects(() => cloud.downloadEncryptedBytes(up.downloadUrl), /25 MB/);
  let cancelled = false;
  downloadResponse = new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(14 * 1024 * 1024)); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(() => cloud.downloadEncryptedBytes(up.downloadUrl), /25 MB/);
  assert.equal(cancelled, true);
  const downloadOnly = new CloudinaryStorageAdapter({
    cloudName: 'review-cloud',
    downloadOnly: true,
    fetchImpl: async () => new Response(Uint8Array.from([1, 2, 3])),
  });
  assert.deepEqual(await downloadOnly.downloadEncryptedBytes(
    'https://res.cloudinary.com/review-cloud/raw/upload/v1/existing.enc'
  ), new Uint8Array([1, 2, 3]));
  await assert.rejects(() => downloadOnly.uploadEncryptedBytes('id', new Uint8Array([1]), 'file'), /download-only/);
  await assert.rejects(() => downloadOnly.downloadEncryptedBytes(
    'https://res.cloudinary.com/another-cloud/raw/upload/v1/existing.enc'
  ), /Cloudinary/);
  const { CloudinaryStorageAdapter: Adapter } = require('../.test-dist/services/cloudinaryService');
  assert.throws(() => new Adapter({ cloudName: 'invalid/path', uploadPreset: 'example' }), /cloud name/i);
  assert.throws(() => new Adapter({ cloudName: 'demo-cloud' }), /preset/i);
  const { execFileSync } = require('node:child_process');
  execFileSync(process.execPath, ['-e', [
    'const assert = require("node:assert/strict");',
    'const { getActiveStorageAdapter } = require("./.test-dist/services/cloudinaryService");',
    'assert.throws(() => getActiveStorageAdapter(), /Cloudinary/);',
  ].join(' ')], { env: {
    ...process.env,
    EXPO_PUBLIC_USE_FIREBASE_EMULATOR: 'false',
    EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME: '',
    EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET: '',
  } });

  console.log('✅ Expo Phase 5 personal security, Vault Health, Backup, and Cloudinary adapter tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
