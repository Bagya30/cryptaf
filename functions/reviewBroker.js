const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { firebaseAssistant } = require('./assistantProvider');
const { getFirestore } = require('firebase-admin/firestore');
const { createVaultHttpHandler } = require('./vaultHttpHandler');
const { VaultError } = require('./vaultBroker');

const PROJECT = 'cryptaf-36296';
const CLOUD = 'dbkwa74hv';
const LIMIT = 16 * 1024;

function reviewConfig(env) {
  const prefix = env.CRYPTAF_REVIEW_RUN_ID;
  const origins = (env.CRYPTAF_WEB_ORIGINS || '').split(',').map(x => x.trim());
  if (env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST ||
      env.CLOUDINARY_CLOUD_NAME !== CLOUD || !/^review_[a-z0-9]{8,24}_$/.test(prefix || '') ||
      origins.some(value => {
        try { const url = new URL(value); return url.origin !== value || url.protocol !== 'https:'; }
        catch { return true; }
      })) throw Error('Invalid review configuration');
  return { prefix };
}

function createReviewGuard({ prefix, verifyRules, readEnrollment }) {
  return async (user, body) => {
    const nominee = ['nominee-list', 'nominee-file', 'nominee-download'].includes(body?.action);
    if (typeof user.uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(user.uid) ||
        (nominee
          ? process.env.CRYPTAF_UNIFIED_VAULT_APPROVED !== 'yes' ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(body.ownerUid || '')
          : !['begin', 'finalize', 'download', 'password-upload-capability'].includes(body?.action) ||
            typeof body.id !== 'string' || !body.id.startsWith(prefix))) {
      throw new VaultError(403, 'Operation is outside this review');
    }
    await verifyRules();
    const enrollment = await readEnrollment(user.uid);
    const ownerEnrollment = nominee ? await readEnrollment(body.ownerUid) : enrollment;
    if (enrollment?.active !== true || enrollment.runId !== prefix ||
        ownerEnrollment?.active !== true || ownerEnrollment.runId !== prefix) {
      throw new VaultError(403, 'Account is outside this review');
    }
  };
}

function hashRules(source) {
  return createHash('sha256').update(source.replace(/\r\n/g, '\n').trim()).digest('hex');
}

function rulesVerifier(credential, expected) {
  return async () => {
    try {
      const auth = await credential.getAccessToken();
      async function read(resource) {
        const response = await fetch('https://firebaserules.googleapis.com/v1/' + resource, {
          headers: { Authorization: 'Bearer ' + auth.access_token },
          redirect: 'error', signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw Error('Rules lookup failed');
        return response.json();
      }
      const release = await read('projects/' + PROJECT + '/releases/cloud.firestore');
      if (!new RegExp('^projects/' + PROJECT + '/rulesets/[A-Za-z0-9_-]+$').test(release.rulesetName || '')) {
        throw Error('Unexpected ruleset');
      }
      const ruleset = await read(release.rulesetName);
      const files = ruleset.source?.files;
      if (files?.length !== 1 || hashRules(files[0].content) !== expected) throw Error('Rules mismatch');
    } catch {
      throw new VaultError(503, 'Deployed Firestore rules could not be verified');
    }
  };
}

async function start() {
  const config = reviewConfig(process.env);
  const expectedRules = hashRules(fs.readFileSync(path.join(__dirname, '../review-rules/proposed.firestore.rules'), 'utf8'));
  if (process.argv[2] === '--check-config') {
    console.log('Review configuration valid. No network requests made.');
    return;
  }
  if (process.argv[2] === '--check-rules' && process.env.CRYPTAF_REVIEW_LIVE_APPROVED === 'read-only') {
    await rulesVerifier(applicationDefault(), expectedRules)();
    console.log('Deployed Firestore rules match the reviewed source.');
    return;
  }
  if (process.argv[2] !== '--serve' || process.env.CRYPTAF_REVIEW_LIVE_APPROVED !== 'yes') {
    throw Error('Explicit live review approval is required');
  }
  const credential = applicationDefault();
  const verifyRules = rulesVerifier(credential, expectedRules);
  await verifyRules();
  initializeApp({ projectId: PROJECT, credential });
  const handler = createVaultHttpHandler({ reviewGuard: createReviewGuard({
    ...config,
    verifyRules,
    readEnrollment: async uid => (await getFirestore().collection('internalReviewEnrollments').doc(uid).get()).data(),
  }) });

  const assistant = firebaseAssistant({
    async verifyUser(token) {
      const user = await getAuth().verifyIdToken(token, true);
      await verifyRules();
      return user;
    },
    async authorize(transaction, db, uid) {
      const enrollment = (await transaction.get(db.collection('internalReviewEnrollments').doc(uid))).data();
      return enrollment?.active === true && enrollment.runId === config.prefix;
    },
  });

  const server = http.createServer(async (request, response) => {
    const res = {
      status(code) { response.statusCode = code; return this; },
      set(key, value) { response.setHeader(key, value); },
      send(data) {
        if (data === undefined) return response.end();
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(data));
      },
    };
    const route = request.url === '/vaultAssets' ? handler :
      request.url === '/askGemini' ? assistant : null;
    if (!route) return res.status(404).send({ error: 'Not found' });
    try {
      if (request.method === 'POST') {
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > LIMIT) {
            res.status(413).send({ error: 'Request too large' });
            return;
          }
          chunks.push(chunk);
        }
        request.body = JSON.parse(Buffer.concat(chunks).toString());
      }
      res.set('Cache-Control', 'no-store');
      await route(request, res);
    } catch {
      if (!response.headersSent) res.status(400).send({ error: 'Invalid request' });
    }
  });
  server.requestTimeout = 15000;
  server.listen(8240, '127.0.0.1', () => console.log('Review broker listening on loopback:8240'));
}

if (require.main === module) {
  start().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { reviewConfig, createReviewGuard, hashRules, rulesVerifier };
