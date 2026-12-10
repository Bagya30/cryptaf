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

  // 4. CloudinaryStorageAdapter upload/download (mocked fetch, no API secret)
  let capturedUrl = '';
  const mockBytes = Uint8Array.from([1, 2, 3, 4, 5]);
  const cloud = new CloudinaryStorageAdapter({
    cloudName: 'demo-cloud',
    uploadPreset: 'cryptaf_vault',
    fetchImpl: async (url, opts) => {
      if (opts && opts.method === 'POST') {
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
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => mockBytes.buffer,
      };
    },
  });

  const up = await cloud.uploadEncryptedBytes('f1', mockBytes, 'test.pdf');
  assert.strictEqual(capturedUrl, 'https://api.cloudinary.com/v1_1/demo-cloud/raw/upload');
  const dl = await cloud.downloadEncryptedBytes(up.downloadUrl);
  assert.deepStrictEqual(dl, mockBytes);

  console.log('✅ Expo Phase 5 personal security, Vault Health, Backup, and Cloudinary adapter tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
