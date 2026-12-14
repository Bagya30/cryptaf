const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { createVaultBroker } = require('../functions/vaultBroker');
const { createCloudinaryAuthorization } = require('../functions/cloudinaryAuthorization');

async function main() {
  const projectId = process.env.CRYPTAF_TEST_PROJECT || 'demo-cryptaf';
  assert.match(projectId, /^demo-cryptaf(?:-[a-z0-9]+)*$/);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^(?:127\.0\.0\.1|localhost):\d+$/);
  const app = initializeApp({ projectId });
  try {
    const signing = createCloudinaryAuthorization({
      cloudName: 'fixture', apiKey: '123', apiSecret: 'synthetic-test-only',
    });
    let clock = Date.now();
    const plaintext = Buffer.from('vault-test');
    const key = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    let size = encrypted.length + 1;
    const record = {
      fileName: 'synthetic.txt', fileType: 'text/plain', category: 'Documents', sizeBytes: 10,
      iv: iv.toString('base64'), ownerWrapIv: Buffer.alloc(12).toString('base64'),
      ownerWrappedDEK: Buffer.alloc(48).toString('base64'), isInheritable: true,
      nomineeWrappedDEK: Buffer.alloc(48).toString('base64'),
      nomineeWrapIv: Buffer.alloc(12).toString('base64'),
      nomineeSalt: Buffer.alloc(16).toString('base64'),
    };
    let attempts = 0;
    const provider = {
      async lookup(id) {
        return { public_id: id, asset_id: 'a'.repeat(32), bytes: size,
          type: 'authenticated', resource_type: 'raw' };
      },
      async destroy() {
        if (++attempts === 1) throw Error('fixture: lost provider response');
      },
    };
    const execute = createVaultBroker({ db: getFirestore(app), signing, provider, now: () => clock });
    const user = 'owner-' + randomUUID();
    const other = 'other-' + randomUUID();
    const id = randomUUID();
    await assert.rejects(execute(user, { action: 'begin', id, bytes: 16 }), { status: 400 });
    const limitId = randomUUID();
    await assert.rejects(execute(user, { action: 'begin', id: limitId, bytes: 10000001 }), { status: 400 });
    await execute(user, { action: 'begin', id: limitId, bytes: 10000000 });
    const begin = await execute(user, { action: 'begin', id, bytes: 26 });
    assert.deepEqual(await execute(user, { action: 'begin', id, bytes: 26 }), begin);
    await assert.rejects(execute(user, { action: 'begin', id, bytes: 27 }), { status: 409 });
    await assert.rejects(execute(other, { action: 'finalize', id, record }), { status: 404 });
    await assert.rejects(execute(user, { action: 'finalize', id, record }), { status: 409 });
    size = encrypted.length;
    await execute(user, { action: 'finalize', id, record });
    assert.equal((await execute(user, { action: 'finalize', id, record })).state, 'active');
    await assert.rejects(execute(user, { action: 'finalize', id, record: { ...record, fileName: 'replacement' } }), { status: 409 });
    const db = getFirestore(app);
    const passwordId = randomUUID();
    assert.deepEqual(await execute(user, { action: 'password-upload-capability', id: passwordId }), { ownerKeyMode: 'password-v1' });
    const passwordRecord = { ...record, ownerKeyMode: 'password-v1', ownerPasswordSalt: Buffer.alloc(16).toString('base64') };
    await execute(user, { action: 'begin', id: passwordId, bytes: 26, ownerKeyMode: 'password-v1' });
    await assert.rejects(execute(user, { action: 'begin', id: passwordId, bytes: 26 }), { status: 409 });
    await assert.rejects(execute(user, { action: 'finalize', id: passwordId, record }), { status: 400 });
    await assert.rejects(execute(user, { action: 'finalize', id: passwordId, record: { ...passwordRecord, ownerPasswordSalt: 'wrong' } }), { status: 400 });
    await execute(user, { action: 'finalize', id: passwordId, record: passwordRecord });
    assert.equal((await db.doc('users/' + user + '/files/' + passwordId).get()).data().ownerPasswordSalt, passwordRecord.ownerPasswordSalt);
    const email = 'nominee@example.test';
    const invite = db.doc('users/' + user + '/nominees/' + email);
    const timer = db.doc('users/' + user + '/publicMeta/info');
    const claims = { uid: other, email, email_verified: true };
    const nominee = (identity = claims) => execute(other, {
      action: 'nominee-download', id, ownerUid: user,
    }, identity);
    await invite.set({ uid: other, email });
    const list = (identity = claims) => execute(other, { action: 'nominee-list', ownerUid: user }, identity);
    const nomineeFile = (fileId, identity = claims) =>
      execute(other, { action: 'nominee-file', ownerUid: user, id: fileId }, identity);
    const legacy = 'legacyFixture';
    const legacyUrl = 'https://res.cloudinary.com/fixture/raw/upload/legacy.enc';
    await db.doc('users/' + user + '/files/' + legacy).set({
      name: 'legacy.txt', encrypted: true, isInheritable: true, downloadUrl: legacyUrl,
      iv: record.iv, salt: 'fixture-salt', nomineeWrappedDEK: { v: 1, iv: record.nomineeWrapIv, ciphertext: record.nomineeWrappedDEK },
    });
    await db.doc('users/' + user + '/files/trashedFixture').set({
      name: 'trashed.txt', encrypted: true, isInheritable: true, deleted: true,
      downloadUrl: legacyUrl, nomineeWrappedDEK: { v: 1 },
    });
    await assert.rejects(list(), { status: 404 });
    const futureDeadline = {
      emergencyEnabled: true, emergencyDeadline: Timestamp.fromMillis(clock + 1),
    };
    await timer.set(futureDeadline);
    await assert.rejects(nominee(), { status: 404 });
    await timer.set({ ...futureDeadline, emergencyDeadline: Timestamp.fromMillis(clock) });
    await assert.rejects(nominee({ ...claims, uid: 'other-uid' }), { status: 404 });
    await assert.rejects(nominee({ ...claims, email_verified: false }), { status: 404 });
    await assert.rejects(nominee({ ...claims, email: 'stale@example.test' }), { status: 404 });
    assert.match((await nominee()).url, /asset\/download/);
    const page = await list();
    assert(page.files.some(file => file.id === id));
    assert(page.files.some(file => file.id === legacy));
    assert(!page.files.some(file => file.id === 'trashedFixture'));
    assert(page.files.every(file => !file.downloadUrl && !file.nomineeWrappedDEK));
    assert.equal((await nomineeFile(legacy)).downloadUrl, legacyUrl);
    assert.equal((await nomineeFile(id)).downloadUrl, 'cryptaf-asset:' + id);
    assert.equal((await nomineeFile(id)).ownerWrappedDEK, undefined);
    await assert.rejects(list({ ...claims, email_verified: false }), { status: 404 });
    await assert.rejects(nomineeFile('trashedFixture'), { status: 404 });
    const subMillisecondFuture = new Timestamp(
      Math.floor(clock / 1000), (clock % 1000) * 1000000 + 1000
    );
    await timer.set({ emergencyEnabled: true, emergencyDeadline: subMillisecondFuture });
    await assert.rejects(nominee(), { status: 404 });
    await timer.set({
      emergencyEnabled: true, emergencyDeadline: Timestamp.fromMillis(clock),
      emergencyResetAt: Timestamp.fromMillis(clock - 3600000), emergencyDurationHours: 1,
    });
    await assert.rejects(nominee(), { status: 404 });
    await timer.set({
      emergencyEnabled: true, emergencyResetAt: Timestamp.fromMillis(clock), emergencyDurationHours: 1,
    });
    await assert.rejects(nominee(), { status: 404 });
    await timer.set({ ...futureDeadline, emergencyDeadline: Timestamp.fromMillis(clock) });
    await invite.update({ revoked: true });
    await assert.rejects(list(), { status: 404 });
    await assert.rejects(nomineeFile(legacy), { status: 404 });
    await assert.rejects(nominee(), { status: 404 });
    await invite.update({ revoked: false });

    const share = await execute(user, { action: 'share', id, recipientUid: other });
    assert.match((await execute(other, { action: 'redeem', token: share.token })).url, /\/asset\/download/);
    await assert.rejects(execute(other, { action: 'revoke', id: share.hash }), { status: 404 });
    await execute(user, { action: 'revoke', id: share.hash });
    await assert.rejects(execute(other, { action: 'redeem', token: share.token }), { status: 404 });
    const expiringShare = await execute(user, { action: 'share', id, recipientUid: other });
    clock += 3600000;
    await assert.rejects(execute(other, { action: 'redeem', token: expiringShare.token }), { status: 404 });
    const beforeTrash = await execute(user, { action: 'share', id, recipientUid: other });
    await assert.rejects(execute('wrong-recipient', { action: 'redeem', token: beforeTrash.token }), { status: 404 });
    await execute(user, { action: 'trash', id });
    await assert.rejects(nominee(), { status: 404 });
    await assert.rejects(execute(user, { action: 'download', id }), { status: 404 });
    await assert.rejects(execute(other, { action: 'redeem', token: beforeTrash.token }), { status: 404 });
    await execute(user, { action: 'restore', id });
    assert.match((await execute(user, { action: 'download', id })).url, /asset\/download/);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(encrypted.subarray(-16));
    assert.deepEqual(Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]), plaintext);
    const wrongKey = createDecipheriv('aes-256-gcm', randomBytes(32), iv);
    wrongKey.setAuthTag(encrypted.subarray(-16));
    wrongKey.update(encrypted.subarray(0, -16));
    assert.throws(() => wrongKey.final());
    await assert.rejects(execute(other, { action: 'redeem', token: beforeTrash.token }), { status: 404 });
    const beforeDelete = await execute(user, { action: 'share', id, recipientUid: other });
    await assert.rejects(execute(user, { action: 'delete', id }), { status: 409 });
    await execute(user, { action: 'trash', id });
    await assert.rejects(execute(user, { action: 'delete', id }), /lost provider response/);
    await assert.rejects(execute(user, { action: 'restore', id }), { status: 409 });
    await assert.rejects(execute(other, { action: 'redeem', token: beforeDelete.token }), { status: 404 });
    assert.equal((await execute(user, { action: 'delete', id })).state, 'deleted');
    assert.equal((await execute(user, { action: 'delete', id })).state, 'deleted');
    assert.equal(attempts, 2);
    const expiring = randomUUID();
    await execute(user, { action: 'begin', id: expiring, bytes: 26 });
    clock += 3600000;
    await assert.rejects(execute(user, { action: 'finalize', id: expiring }), { status: 409 });
    clock += 3600000;
    assert.equal((await execute(user, { action: 'reconcile', id: expiring })).state, 'abandoned');
    assert.equal((await execute(user, { action: 'reconcile', id: expiring })).state, 'abandoned');
    console.log('Firestore broker integration passed with an injected provider test transport.');
  } finally {
    await deleteApp(app);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
