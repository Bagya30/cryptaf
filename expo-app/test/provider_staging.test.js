const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');

test('staging verifies its project and never sends a token to the production assistant', async () => {
  const moduleId = require.resolve('../.test-dist/config/firebase');
  const assistantId = require.resolve('../.test-dist/services/assistantService');
  const names = {
    EXPO_PUBLIC_CRYPTAF_PROVIDER_STAGING: 'true',
    EXPO_PUBLIC_USE_FIREBASE_EMULATOR: 'false',
    EXPO_PUBLIC_CRYPTAF_STAGING_PROJECT: 'cryptaf-test-fixture',
    EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'cryptaf-test-fixture',
    EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: 'cryptaf-test-fixture.firebaseapp.com',
    EXPO_PUBLIC_FIREBASE_APP_ID: '1:100:web:abc123',
    EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '100',
    EXPO_PUBLIC_FIREBASE_API_KEY: 'AIza_fakePublicFixtureOnly01234567',
    EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET: '',
  };
  const prior = Object.fromEntries(Object.keys(names).map((name) => [name, process.env[name]]));
  Object.assign(process.env, names);
  const load = Module._load;
  Module._load = function (id, ...args) {
    if (id === 'firebase/app') {
      return { getApps: () => [{ name: '[DEFAULT]', options: { projectId: 'cryptaf-36296' } }] };
    }
    return load.call(this, id, ...args);
  };
  try {
    const config = require(moduleId);
    assert.equal(config.stagingProjectId(), 'cryptaf-test-fixture');
    assert.throws(() => config.getFirebaseServices(), /different target/);
    const { askCryptafAssistant } = require(assistantId);
    let requests = 0;
    const fetchImpl = async () => {
      requests++;
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Fixture' }] } }] }) };
    };
    const params = { message: 'Test', idToken: 'fixture-token', fetchImpl };
    await assert.rejects(askCryptafAssistant({
      ...params, endpointUrl: 'https://us-central1-cryptaf-36296.cloudfunctions.net/askGemini',
    }), /outside the allowed/);
    assert.equal(requests, 0);
    assert.equal(await askCryptafAssistant({
      ...params, endpointUrl: 'https://us-central1-cryptaf-test-fixture.cloudfunctions.net/askGemini',
    }), 'Fixture');

    process.env.EXPO_PUBLIC_CRYPTAF_STAGING_PROJECT = 'cryptaf-36296';
    assert.throws(() => config.stagingProjectId(), /separate staging/);
  } finally {
    Module._load = load;
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    delete require.cache[moduleId];
    delete require.cache[assistantId];
  }
});

test('unified broker configuration accepts only canonical HTTPS Vercel endpoints', () => {
  const { parseUnifiedVaultEndpoint, BROKER_MAX_PLAINTEXT_BYTES } =
    require('../.test-dist/services/vaultBrokerConfig');
  const valid = 'https://cryptaf-vault.vercel.app/vaultAssets';
  assert.equal(parseUnifiedVaultEndpoint(valid).href, valid);
  for (const invalid of [
    '', 'http://cryptaf-vault.vercel.app/vaultAssets', 'https://cryptaf-vault.vercel.app:443/vaultAssets',
    'https://cryptaf-vault.vercel.app.evil.test/vaultAssets', 'https://user@cryptaf-vault.vercel.app/vaultAssets',
    valid + '?q=1', valid + '#fragment', 'https://cryptaf-vault.vercel.app/api/vault-assets',
  ]) assert.throws(() => parseUnifiedVaultEndpoint(invalid));
  assert.equal(BROKER_MAX_PLAINTEXT_BYTES, 9_999_984);
});
