const { createServer } = require('node:http');
const { Readable } = require('node:stream');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createVercelBroker, createWifAuth, healthResponse, MAX_JSON } = require('./vercelBroker');

const origin = 'https://cryptaf-36296.web.app';
const env = {
  GCLOUD_PROJECT: 'cryptaf-36296', CLOUDINARY_CLOUD_NAME: 'dbkwa74hv',
  CLOUDINARY_API_KEY: '123', CLOUDINARY_API_SECRET: 'fixture',
  CRYPTAF_WEB_ORIGINS: origin, CRYPTAF_UNIFIED_VAULT_APPROVED: 'yes',
  CRYPTAF_UNIFIED_RULES_SHA256: 'a'.repeat(64), GCP_PROJECT_NUMBER: '123456789012',
  GCP_WORKLOAD_IDENTITY_POOL_ID: 'cryptaf-vercel',
  GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID: 'cryptaf-hobby',
  GCP_SERVICE_ACCOUNT_EMAIL: 'cryptaf-broker@cryptaf-36296.iam.gserviceaccount.com',
};

test('HTTPS host adapter validates browser, native, and streamed HTTP requests', async t => {
  let calls = 0;
  const handler = createVercelBroker({ env, initialize: () => (req, res) => {
    calls++;
    assert.equal(req.headers.authorization, 'Bearer fixture');
    return res.status(200).send({ action: req.body.action });
  } });
  const server = createServer((req, res) => req.url === '/healthz'
    ? healthResponse(req, res, env) : handler(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const headers = { authorization: 'Bearer fixture', 'content-type': 'application/json' };
  const post = (body, extra = {}) => fetch(url + '/vaultAssets', {
    method: 'POST', headers: { ...headers, ...extra }, body,
    ...(typeof body === 'string' ? {} : { duplex: 'half' }),
  });
  const body = '{"action":"download"}';
  const health = await fetch(url + '/healthz');
  assert.deepEqual(await health.json(), { status: 'configured' });
  assert.equal(health.headers.get('cache-control'), 'no-store');
  const preflight = await fetch(url + '/vaultAssets', { method: 'OPTIONS', headers: {
    origin, 'access-control-request-method': 'POST',
    'access-control-request-headers': 'authorization, content-type',
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal((await post(body, { origin: origin + '.invalid' })).status, 403);
  assert.equal((await post(body, { origin: 'null' })).status, 403);
  assert.equal((await post(body, { authorization: 'Basic fixture' })).status, 401);
  assert.equal((await post(body, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post(body, { 'content-encoding': 'gzip' })).status, 415);
  assert.equal((await post('[{"action":"download"}]')).status, 400);
  assert.equal((await post('{"action":"unsupported"}')).status, 400);
  assert.equal((await post('{"action":')).status, 400);
  assert.equal((await post(' '.repeat(MAX_JSON + 1))).status, 413);
  assert.equal((await post(Readable.from([Buffer.alloc(MAX_JSON), Buffer.from('x')]))).status, 413);
  const accepted = await post(body, { origin });
  assert.deepEqual(await accepted.json(), { action: 'download' });
  assert.equal(accepted.headers.get('access-control-allow-origin'), origin);
  assert.equal((await post(body)).status, 200);
  assert.equal(calls, 2);
});

test('invalid config fails closed and never initializes upstream credentials', async () => {
  for (const invalid of [{ CRYPTAF_WEB_ORIGINS: '*' }, { FIRESTORE_EMULATOR_HOST: '' },
    { GCP_SERVICE_ACCOUNT_EMAIL: 'wrong@example.test' }, { CLOUDINARY_API_SECRET: '' }]) {
    let response;
    const res = { setHeader() {}, end(body) { response = JSON.parse(body); } };
    const handler = createVercelBroker({
      env: { ...env, ...invalid }, initialize() { assert.fail('Unexpected provider access'); },
    });
    await handler({ headers: {}, method: 'POST' }, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(response, { error: 'Vault broker is unavailable' });
  }
});

test('WIF uses a scoped external account with short-lived credentials and no key fallback', async () => {
  const sdk = { credentials: { expiry_date: Date.now() + 3_600_000 },
    getAccessToken: async () => ({ token: 'fixture-access' }) };
  const { auth, credential } = createWifAuth(env, options => {
    assert.match(options.audience, /\/projects\/123456789012\/locations\/global\//);
    assert.match(options.service_account_impersonation_url, /cryptaf-broker@cryptaf-36296/);
    assert.equal(options.token_url, 'https://sts.googleapis.com/v1/token');
    assert.equal(options.subject_token_supplier.getSubjectToken(), 'fixture-oidc');
    return sdk;
  }, () => 'fixture-oidc');
  assert.equal(auth, sdk);
  const token = await credential.getAccessToken();
  assert.equal(token.access_token, 'fixture-access');
  assert(token.expires_in > 3500 && token.expires_in <= 3600);
  sdk.credentials.expiry_date = Date.now() - 1000;
  await assert.rejects(credential.getAccessToken(), /credential is unavailable/);
});

test('Firestore REST forwards the injected Google credential without ADC', async t => {
  const { Firestore } = require('@google-cloud/firestore');
  const { OAuth2Client } = require('google-auth-library');
  const credential = new OAuth2Client();
  credential.setCredentials({ access_token: 'fixture-firestore-token' });
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, authorization: req.headers.authorization });
    res.setHeader('Content-Type', 'application/json');
    res.end('{"documents":[]}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const db = new Firestore({
    projectId: 'demo-cryptaf-vercel', preferRest: true, auth: credential,
    host: '127.0.0.1:' + server.address().port, ssl: false,
  });
  try {
    assert.deepEqual(await db.collection('synthetic').listDocuments(), []);
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /demo-cryptaf-vercel/);
    assert.equal(requests[0].authorization, 'Bearer fixture-firestore-token');
  } finally {
    await db.terminate();
  }
});

test('shared handler verifies revocation and hosted writes default to paused', async () => {
  const { createVaultHttpHandler } = require('./vaultHttpHandler');
  let checks = 0;
  const handler = createVaultHttpHandler({
    env, requireExplicitWriteEnable: true,
    getAuth: () => ({ async verifyIdToken(token, revoked) {
      assert.equal(token, 'fixture');
      assert.equal(revoked, true);
      checks++;
      return { uid: 'fixture', email_verified: true };
    } }),
    getFirestore: () => ({ doc: () => ({ get: async () => ({ get: () => false }) }) }),
  });
  const res = { statusCode: 0, status(code) { this.statusCode = code; return this; },
    set() { return this; }, send(data) { this.data = data; } };
  await handler({ method: 'POST', headers: { authorization: 'Bearer fixture' },
    body: { action: 'begin' } }, res);
  assert.equal(checks, 1);
  assert.equal(res.statusCode, 503);
  assert.match(res.data.error, /temporarily paused/);
});
