const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const { createCloudinaryAuthorization } = require('../functions/cloudinaryAuthorization');

test('Cloudinary descriptors sign only scoped authenticated raw asset parameters', () => {
  const provider = createCloudinaryAuthorization({
    cloudName: 'staging-fixture', apiKey: '123456', apiSecret: 'fixture-only',
  });
  const id = provider.newPublicId();
  assert.notEqual(id, provider.newPublicId());
  const { url, fields } = provider.upload(id);
  assert.equal(url, 'https://api.cloudinary.com/v1_1/staging-fixture/raw/upload');
  assert.equal(fields.overwrite, false);
  const material = 'overwrite=false&public_id=' + id + '&timestamp=' + fields.timestamp +
    '&type=authenticatedfixture-only';
  assert.equal(fields.signature, createHash('sha256').update(material).digest('hex'));
  const download = new URL(provider.download(id));
  assert.equal(Number(download.searchParams.get('expires_at')) -
    Number(download.searchParams.get('timestamp')), 60);
  assert.equal(download.searchParams.get('type'), 'authenticated');
  assert.equal(provider.destroy('b'.repeat(32)).fields.invalidate, true);
  assert.throws(() => provider.upload('personal-file.pdf'), /opaque/);
  assert.throws(() => provider.destroy(id), /verified/);
});
