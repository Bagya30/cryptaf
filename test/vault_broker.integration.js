const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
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
    let size = 11;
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
    const begin = await execute(user, { action: 'begin', id, bytes: 10 });
    assert.deepEqual(await execute(user, { action: 'begin', id, bytes: 10 }), begin);
    await assert.rejects(execute(user, { action: 'begin', id, bytes: 11 }), { status: 409 });
    await assert.rejects(execute(other, { action: 'finalize', id }), { status: 404 });
    await assert.rejects(execute(user, { action: 'finalize', id }), { status: 409 });
    size = 10;
    await execute(user, { action: 'finalize', id });
    assert.equal((await execute(user, { action: 'finalize', id })).state, 'active');
    const share = await execute(user, { action: 'share', id });
    assert.match((await execute(other, { action: 'redeem', token: share.token })).url, /\/asset\/download/);
    await assert.rejects(execute(other, { action: 'revoke', id: share.hash }), { status: 404 });
    await execute(user, { action: 'revoke', id: share.hash });
    await assert.rejects(execute(other, { action: 'redeem', token: share.token }), { status: 404 });
    const beforeDelete = await execute(user, { action: 'share', id });
    await assert.rejects(execute(user, { action: 'delete', id }), /lost provider response/);
    await assert.rejects(execute(other, { action: 'redeem', token: beforeDelete.token }), { status: 404 });
    assert.equal((await execute(user, { action: 'delete', id })).state, 'deleted');
    assert.equal((await execute(user, { action: 'delete', id })).state, 'deleted');
    assert.equal(attempts, 2);
    const expiring = randomUUID();
    await execute(user, { action: 'begin', id: expiring, bytes: 10 });
    clock += 3600000;
    await assert.rejects(execute(user, { action: 'finalize', id: expiring }), { status: 409 });
    console.log('Firestore broker integration passed with an injected provider test transport.');
  } finally {
    await deleteApp(app);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
