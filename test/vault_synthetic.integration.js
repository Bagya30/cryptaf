const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { createSyntheticScope, REVIEW_RULES_SHA256 } = require('../functions/syntheticVaultScope');
const { createVaultBroker } = require('../functions/vaultBroker');
const { createCloudinaryAuthorization } = require('../functions/cloudinaryAuthorization');

async function main() {
  const projectId = process.env.CRYPTAF_TEST_PROJECT || 'demo-cryptaf-synthetic';
  assert.match(projectId, /^demo-cryptaf(?:-[a-z0-9]+)*$/);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
  const app = initializeApp({ projectId });
  try {
    const db = getFirestore(app);
    const prefix = 'review_' + randomUUID().replace(/-/g, '').slice(0, 16) + '_';
    const owner = 'owner-' + randomUUID();
    const nominee = 'nominee-' + randomUUID();
    const email = 'nominee@example.test';
    const scope = createSyntheticScope({
      CRYPTAF_SYNTHETIC_ONLY: 'yes', CRYPTAF_REVIEW_RUN_ID: prefix,
      CRYPTAF_SYNTHETIC_OWNER_UID: owner, CRYPTAF_SYNTHETIC_NOMINEE_UID: nominee,
      CRYPTAF_UNIFIED_RULES_SHA256: REVIEW_RULES_SHA256,
    });
    const signing = createCloudinaryAuthorization({
      cloudName: 'fixture', apiKey: '123', apiSecret: 'fixture-only', syntheticScope: scope,
    });
    const lookups = [];
    const provider = {
      async lookup(publicId) {
        lookups.push(publicId);
        return { public_id: publicId, asset_id: 'a'.repeat(32), bytes: 26,
          type: 'authenticated', resource_type: 'raw' };
      },
    };
    const invoke = createVaultBroker({ db, signing, provider, syntheticScope: scope });
    const ownerCall = body => invoke(owner, body, { uid: owner, email_verified: true });
    const nomineeCall = body => invoke(nominee, { ...body, ownerUid: owner },
      { uid: nominee, email, email_verified: true });
    const id = prefix + randomUUID();
    const forged = prefix + randomUUID();
    const legacy = prefix + randomUUID();
    const otherRun = 'review_12345678_' + randomUUID();
    const enc = n => Buffer.alloc(n).toString('base64');
    const record = {
      fileName: 'synthetic.txt', fileType: 'text/plain', category: 'Documents', sizeBytes: 10,
      iv: enc(12), ownerWrapIv: enc(12), ownerWrappedDEK: enc(48), isInheritable: true,
      nomineeWrappedDEK: enc(48), nomineeWrapIv: enc(12), nomineeSalt: enc(16),
      ownerKeyMode: 'password-v1', ownerPasswordSalt: enc(16),
    };
    const user = db.collection('users').doc(owner);
    const production = db.collection('internalVaultOwners').doc(owner);
    const enroll = uid => db.collection('internalReviewEnrollments').doc(uid);
    const priorAsset = { id: forged, ownerId: owner, publicId: 'cryptaf_' + randomUUID(),
      state: 'active', assetId: 'b'.repeat(32) };
    await Promise.all([
      production.set({ id: owner, state: 'active', existingSentinel: true }),
      production.collection('assets').doc(forged).set(priorAsset),
      user.collection('files').doc(forged).set({
        schemaVersion: 2, deleted: false, isInheritable: true, brokerAssetId: priorAsset.assetId,
        downloadUrl: 'cryptaf-asset:' + forged, nomineeWrappedDEK: enc(48),
      }),
      user.collection('files').doc(legacy).set({
        encrypted: true, isInheritable: true, downloadUrl: 'https://res.cloudinary.com/fixture/raw/upload/example.enc',
        nomineeWrappedDEK: { v: 1 },
      }),
      enroll(owner).set({ active: true, runId: prefix }),
      enroll(nominee).set({ active: true, runId: prefix }),
      user.collection('nominees').doc(email).set({ uid: nominee }),
    ]);
    await scope.assertEnrollment(db);
    await assert.rejects(ownerCall({ action: 'download', id: forged }), { status: 404 });
    await assert.rejects(ownerCall({ action: 'download', id: legacy }), { status: 404 });
    await assert.rejects(ownerCall({ action: 'begin', id: otherRun, bytes: 26 }), { status: 403 });
    await assert.rejects(ownerCall({ action: 'download', id: prefix + '../' + randomUUID() }), { status: 403 });
    await assert.rejects(ownerCall({ action: 'share', id }), { status: 403 });
    await assert.rejects(invoke('existing-user', { action: 'download', id },
      { uid: 'existing-user', email_verified: true }), { status: 403 });
    await assert.rejects(nomineeCall({ action: 'download', id }), { status: 403 });
    await assert.rejects(invoke(nominee, { action: 'nominee-list', ownerUid: 'existing-user' },
      { uid: nominee, email, email_verified: true }), { status: 403 });
    await assert.rejects(ownerCall({ action: 'finalize', id, record }), { status: 404 });
    assert.deepEqual(lookups, []);

    const begin = await ownerCall({ action: 'begin', id, bytes: 26, ownerKeyMode: 'password-v1' });
    assert(scope.permitsPublicId(begin.upload.fields.public_id));
    assert.deepEqual(await ownerCall({ action: 'begin', id, bytes: 26, ownerKeyMode: 'password-v1' }), begin);
    await ownerCall({ action: 'finalize', id, record });
    assert.deepEqual(lookups, [begin.upload.fields.public_id]);
    assert.match((await ownerCall({ action: 'download', id })).url, /asset\/download/);
    const timer = user.collection('publicMeta').doc('info');
    await timer.set({ emergencyEnabled: true, emergencyDeadline: Timestamp.fromMillis(Date.now() + 60_000) });
    await assert.rejects(nomineeCall({ action: 'nominee-download', id }), { status: 404 });
    await timer.update({ emergencyDeadline: Timestamp.fromMillis(Date.now() - 1000) });

    const listed = await nomineeCall({ action: 'nominee-list' });
    assert.deepEqual(listed.files.map(file => file.id), [id]);
    assert.equal(listed.files[0].downloadUrl, undefined);
    assert.equal((await nomineeCall({ action: 'nominee-file', id })).ownerWrappedDEK, undefined);
    assert.match((await nomineeCall({ action: 'nominee-download', id })).url, /asset\/download/);
    await assert.rejects(nomineeCall({ action: 'nominee-list', cursor: otherRun }), { status: 403 });
    await assert.rejects(nomineeCall({ action: 'nominee-file', id: legacy }), { status: 404 });
    await assert.rejects(nomineeCall({ action: 'nominee-download', id: forged }), { status: 404 });
    await ownerCall({ action: 'trash', id });
    await assert.rejects(ownerCall({ action: 'download', id }), { status: 404 });
    await assert.rejects(nomineeCall({ action: 'nominee-download', id }), { status: 404 });
    await ownerCall({ action: 'restore', id });
    await user.collection('nominees').doc(email).update({ revoked: true });
    await assert.rejects(nomineeCall({ action: 'nominee-download', id }), { status: 404 });
    await enroll(nominee).update({ active: false });
    await assert.rejects(scope.assertEnrollment(db), { status: 403 });
    assert.deepEqual((await production.get()).data(), { id: owner, state: 'active', existingSentinel: true });
    assert.deepEqual((await production.collection('assets').doc(forged).get()).data(), priorAsset);
    console.log('Synthetic broker integration passed: isolated assets, roles, nominee and lifecycle gates.');
  } finally {
    await deleteApp(app);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
