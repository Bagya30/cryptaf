const assert = require('node:assert/strict');
const { test } = require('node:test');
const { hashShareToken, newShareCapability, permitsExternalDelivery } = require('../functions/externalShareAuthorization');

test('external capability is opaque and delivery fails closed after state changes', () => {
  const { token, hash } = newShareCapability();
  assert.equal(hashShareToken(token), hash);
  assert.notEqual(newShareCapability().token, token);
  assert.throws(() => hashShareToken('guess'));
  const assetId = 'b'.repeat(32);
  const grant = { state: 'active', ownerId: 'owner', fileId: 'file', assetId, expiresAtMs: 1000 };
  const owner = { id: 'owner', state: 'active' };
  const file = { id: 'file', ownerId: 'owner', state: 'active', assetId };
  const inputs = { grant, owner, file, nowMs: 999 };
  assert.equal(permitsExternalDelivery(inputs), true);
  for (const override of [
    { nowMs: 1000 },
    { grant: { ...grant, state: 'revoked' } },
    { owner: { ...owner, state: 'deleting' } },
    { file: { ...file, state: 'trashed' } },
    { file: { ...file, assetId: 'c'.repeat(32) } },
    { file: { ...file, ownerId: 'other' } },
  ]) assert.equal(permitsExternalDelivery({ ...inputs, ...override }), false);
});
