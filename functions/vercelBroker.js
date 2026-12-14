const { TextDecoder } = require('node:util');
const { createSyntheticScope, SYNTHETIC_ACTIONS } = require('./syntheticVaultScope');

const PROJECT = 'cryptaf-36296';
const CLOUD = 'dbkwa74hv';
const MAX_JSON = 16 * 1024;


function readConfig(env) {
  const origins = (env.CRYPTAF_WEB_ORIGINS ?? '').split(',').map(value => value.trim());
  if (!origins.length || !origins.every(value => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.origin === value &&
        /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname) && /[a-z]$/.test(url.hostname);
    } catch {
      return false;
    }
  }) || env.GCLOUD_PROJECT !== PROJECT || env.CLOUDINARY_CLOUD_NAME !== CLOUD ||
      !/^\d+$/.test(env.CLOUDINARY_API_KEY ?? '') ||
      !env.CLOUDINARY_API_SECRET?.trim() ||
      env.CRYPTAF_UNIFIED_VAULT_APPROVED !== 'yes' ||
      !/^[a-f0-9]{64}$/.test(env.CRYPTAF_UNIFIED_RULES_SHA256 ?? '') ||
      !/^\d{6,20}$/.test(env.GCP_PROJECT_NUMBER ?? '') ||
      !/^[a-z][a-z0-9-]{3,31}$/.test(env.GCP_WORKLOAD_IDENTITY_POOL_ID ?? '') ||
      !/^[a-z][a-z0-9-]{3,31}$/.test(env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID ?? '') ||
      !new RegExp('^[a-z][a-z0-9-]{4,28}@' + PROJECT + '\\.iam\\.gserviceaccount\\.com$')
        .test(env.GCP_SERVICE_ACCOUNT_EMAIL ?? '') ||
      env.FIRESTORE_EMULATOR_HOST !== undefined || env.FIREBASE_AUTH_EMULATOR_HOST !== undefined) {
    throw new Error('Broker configuration is incomplete');
  }
  return { origins: new Set(origins), scope: createSyntheticScope(env) };
}

function createWifAuth(env, fromJSON, getSubjectToken) {
  const auth = fromJSON({
    type: 'external_account',
    audience: '//iam.googleapis.com/projects/' + env.GCP_PROJECT_NUMBER +
      '/locations/global/workloadIdentityPools/' + env.GCP_WORKLOAD_IDENTITY_POOL_ID +
      '/providers/' + env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url: 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' +
      env.GCP_SERVICE_ACCOUNT_EMAIL + ':generateAccessToken',
    subject_token_supplier: { getSubjectToken },
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });
  if (!auth) throw new Error('Broker credential configuration is invalid');
  const credential = {
    async getAccessToken() {
      const { token } = await auth.getAccessToken();
      const expires = Math.floor((auth.credentials.expiry_date - Date.now()) / 1000);
      if (!token || !Number.isSafeInteger(expires) || expires <= 0) {
        throw new Error('Broker credential is unavailable');
      }
      return { access_token: token, expires_in: expires };
    },
  };
  return { auth, credential };
}

function createRuntime(env, syntheticScope) {
  const { getVercelOidcTokenSync } = require('@vercel/oidc');
  const { ExternalAccountClient } = require('google-auth-library');
  const { Firestore } = require('@google-cloud/firestore');
  const { initializeApp } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  const { createVaultHttpHandler } = require('./vaultHttpHandler');
  const { rulesVerifier } = require('./reviewBroker');
  const { auth, credential } = createWifAuth(env, ExternalAccountClient.fromJSON, () => getVercelOidcTokenSync());
  const app = initializeApp({ projectId: PROJECT, credential }, 'cryptaf-vercel');
  // Firebase Admin Firestore only accepts ADC or private-key credentials.
  // Pass the same external-account client directly to the Google Firestore SDK.
  const db = new Firestore({ projectId: PROJECT, preferRest: true, auth });
  return createVaultHttpHandler({
    getAuth: () => getAuth(app), getFirestore: () => db, rulesCredential: credential,
    env, requireExplicitWriteEnable: true, syntheticScope,
    verifySyntheticRules: rulesVerifier(credential, env.CRYPTAF_UNIFIED_RULES_SHA256),
  });
}

function respond(res, status, data) {
  res.statusCode = status;
  if (data === undefined) return res.end();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(data));
}

function healthResponse(req, res, env = process.env) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.setHeader('Allow', 'GET, HEAD');
    return respond(res, 405, { error: 'Method not allowed' });
  }
  let ready = false;
  try { readConfig(env); ready = true; } catch { /* Keep configuration details private. */ }
  return respond(res, ready ? 200 : 503, req.method === 'HEAD' ? undefined :
    { status: ready ? 'configured' : 'unavailable' });
}

async function readBody(req) {
  const length = req.headers['content-length'];
  if (length !== undefined && !/^\d+$/.test(length)) {
    return { status: 400, error: 'Invalid content length' };
  }
  if (Number(length) > MAX_JSON) return { status: 413, error: 'Request too large' };
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > MAX_JSON) return { status: 413, error: 'Request too large' };
      chunks.push(chunk);
    }
    if (length !== undefined && Number(length) !== size) throw new Error('Length mismatch');
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!body || Array.isArray(body) || typeof body !== 'object' || !SYNTHETIC_ACTIONS.has(body.action)) {
      throw new Error('Invalid action');
    }
    return { body };
  } catch {
    return { status: 400, error: 'Invalid vault request' };
  }
}

function createVercelBroker({ env = process.env, initialize = createRuntime } = {}) {
  let handler;
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    let config;
    try { config = readConfig(env); } catch {
      return respond(res, 503, { error: 'Vault broker is unavailable' });
    }
    const { origin } = req.headers;
    if (origin !== undefined) {
      if (!config.origins.has(origin)) return respond(res, 403, { error: 'Origin is not allowed' });
      res.setHeader('Access-Control-Allow-Origin', origin);
    }
    if (req.method === 'OPTIONS') {
      const requested = req.headers['access-control-request-headers'] ?? '';
      if (!origin || req.headers['access-control-request-method'] !== 'POST' ||
          !requested.split(',').every(value => ['', 'authorization', 'content-type'].includes(value.trim().toLowerCase()))) {
        return respond(res, 400, { error: 'Invalid preflight' });
      }
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      return respond(res, 204);
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return respond(res, 405, { error: 'Method not allowed' });
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '') ||
        (req.headers['content-encoding'] ?? 'identity') !== 'identity') {
      return respond(res, 415, { error: 'Expected UTF-8 JSON' });
    }
    const authorization = req.headers.authorization;
    if (typeof authorization !== 'string' || authorization.length > 8192 ||
        !/^Bearer [^\s,]+$/.test(authorization)) {
      return respond(res, 401, { error: 'Sign-in required' });
    }
    const payload = await readBody(req);
    if (!payload.body) return respond(res, payload.status, { error: payload.error });
    try {
      handler ??= initialize(env, config.scope);
      return await handler({ method: req.method, headers: req.headers, body: payload.body }, {
        status(status) { res.statusCode = status; return this; },
        set(key, value) { res.setHeader(key, value); return this; },
        send(data) { return respond(res, res.statusCode, data); },
      });
    } catch {
      if (!res.headersSent) return respond(res, 503, { error: 'Vault broker is unavailable' });
    }
  };
}

module.exports = { MAX_JSON, createVercelBroker, createWifAuth, healthResponse };
